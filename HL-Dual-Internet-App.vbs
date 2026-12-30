Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = dir
' Start balancer.mjs hidden (no black terminal window)
WshShell.Run "node balancer.mjs", 0, False
WScript.Sleep 1800
' Open dashboard as a standalone app window (Chrome or Edge fallback)
chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
If fso.FileExists(chrome) Then
  WshShell.Run """" & chrome & """ --app=http://127.0.0.1:8899", 1, False
ElseIf fso.FileExists(edge) Then
  WshShell.Run """" & edge & """ --app=http://127.0.0.1:8899", 1, False
Else
  WshShell.Run "http://127.0.0.1:8899", 1, False
End If
