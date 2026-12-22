const I18n = (() => {
  const defaultLocale = 'pt-BR';
  const languages = {
    'pt-BR': 'Português (Brasil)',
    en: 'English',
    es: 'Español',
    fr: 'Français',
    de: 'Deutsch',
    'zh-Hans': '简体中文',
  };
  const translatedAttributes = ['aria-label', 'title', 'placeholder'];
  const bindings = new WeakMap();
  let locale = defaultLocale;

  function supported(language) {
    return typeof language === 'string' && Object.hasOwn(languages, language);
  }

  function systemLocale(preferences) {
    const localesByLanguage = { pt: 'pt-BR', en: 'en', es: 'es', fr: 'fr', de: 'de', zh: 'zh-Hans' };
    for (const preference of preferences) {
      const matching = localesByLanguage[preference.toLowerCase().split('-')[0]];
      if (matching) return matching;
    }
    return defaultLocale;
  }

  function message(key, values = {}) {
    return { key, values };
  }

  function parts(key, values) {
    const template = UI_MESSAGES[locale][key] ?? UI_MESSAGES[defaultLocale][key] ?? key;
    return template.split(/\{(\w+)\}/).map((part, index) => {
      if (index % 2 === 0) return part;
      const value = values?.[part];
      if (value instanceof Node) return value;
      if (value && typeof value === 'object' && value.key) return translate(value.key, value.values);
      return String(value ?? '');
    });
  }

  function translate(key, values) {
    return parts(key, values).map((part) => part instanceof Node ? part.textContent : part).join('');
  }

  function render(element, attribute) {
    const marker = attribute ? `data-i18n-${attribute}` : 'data-i18n';
    const key = element.getAttribute(marker);
    if (!key) return;
    const values = bindings.get(element)?.[marker];
    if (attribute) element.setAttribute(attribute, translate(key, values));
    else element.replaceChildren(...parts(key, values));
  }

  function bind(element, attribute, key, values) {
    if (!element) return;
    const marker = attribute ? `data-i18n-${attribute}` : 'data-i18n';
    const previous = bindings.get(element) || {};
    bindings.set(element, { ...previous, [marker]: values });
    element.setAttribute(marker, key);
    render(element, attribute);
  }

  function apply(language) {
    locale = supported(language) ? language : defaultLocale;
    document.documentElement.lang = locale;
    document.querySelectorAll('[data-i18n]').forEach((element) => render(element));
    for (const attribute of translatedAttributes) {
      document.querySelectorAll(`[data-i18n-${attribute}]`).forEach((element) => render(element, attribute));
    }
  }

  function populateLanguages(select) {
    for (const [value, label] of Object.entries(languages)) {
      const option = new Option(label, value);
      option.lang = value;
      select.add(option);
    }
  }

  return {
    apply,
    attribute: (element, attribute, key, values) => bind(element, attribute, key, values),
    message,
    populateLanguages,
    supported,
    systemLocale,
    text: (element, key, values) => bind(element, null, key, values),
    translate,
  };
})();
