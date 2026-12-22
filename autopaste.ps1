Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinKeyboard {
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
    public static void SendPaste() {
        keybd_event(0x11, 0, 0, 0); // VK_CONTROL down
        keybd_event(0x56, 0, 0, 0); // 'V' down
        keybd_event(0x56, 0, 2, 0); // 'V' up
        keybd_event(0x11, 0, 2, 0); // VK_CONTROL up
    }
}
"@
Start-Sleep -Milliseconds 80
[WinKeyboard]::SendPaste()
