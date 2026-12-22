!macro NSIS_HOOK_POSTINSTALL
  ; Pass the first-launch locale to the app beside the installed executable.
  Push $0
  Push $1
  StrCpy $1 "pt-BR"
  ${If} $LANGUAGE == ${LANG_ENGLISH}
    StrCpy $1 "en"
  ${ElseIf} $LANGUAGE == ${LANG_SPANISHINTERNATIONAL}
    StrCpy $1 "es"
  ${ElseIf} $LANGUAGE == ${LANG_FRENCH}
    StrCpy $1 "fr"
  ${ElseIf} $LANGUAGE == ${LANG_GERMAN}
    StrCpy $1 "de"
  ${ElseIf} $LANGUAGE == ${LANG_SIMPCHINESE}
    StrCpy $1 "zh-Hans"
  ${EndIf}
  ClearErrors
  FileOpen $0 "$INSTDIR\installer-language" w
  ${IfNot} ${Errors}
    FileWrite $0 "$1"
    FileClose $0
  ${EndIf}
  ClearErrors
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\installer-language"
  RMDir "$INSTDIR"
!macroend
