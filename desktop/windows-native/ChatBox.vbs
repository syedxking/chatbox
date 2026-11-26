' ChatBox — silent launcher (no console window).
' Double-click this file, or use the shortcut created by "Install ChatBox.bat".
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.Run """" & scriptDir & "\ChatBox.bat""", 0, False
