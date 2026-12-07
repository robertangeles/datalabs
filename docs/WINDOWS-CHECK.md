# Windows check

The installer's silent install, launch, uninstall and `/D=` install ran on a real Windows runner (GitHub Actions, `windows-installer` workflow; steps 1-3, 12 and 13 below in headless form). The file association (opening a project), the Windows key store and the uninstall cleanup were checked there too. The full end-to-end suite also passes there (431 passed, 4 skipped for live servers, 0 failed; docs/V1.md). What nobody has done is run it by hand on a desktop. Under Wine the installer exits with code 2 before installing (Wine's PowerShell stub makes its "is the app running" check abort); with that stub disabled, Wine 11.0 ran the silent install, first launch, uninstall and a `/D=` install (see `docs/V1.md`). What Wine cannot settle is the real running-app check, SmartScreen, Start-menu and Explorer integration, UAC, the credential store and NTLM: only a real Windows machine does. This list takes about 20 minutes. Send back the result of each line: PASS, FAIL (what you saw, ideally a screenshot) or SKIPPED (why).

File to test: the Windows installer from the [latest release](https://github.com/robertangeles/datalabs/releases/latest), `Archos-DataLabs-<version>_windows-client.exe`. Note the `<version>` in its name (for example 1.3.4): step 3 checks it. It is not code-signed, so Windows SmartScreen may warn ("Windows protected your PC": More info, Run anyway). That warning is expected and is not a failure.

## Install

1. Run the installer normally (double-click). It should offer the install folder (per-user, not all users). Finish with the defaults. PASS if it installs without an error dialog and a Start-menu entry "Archos DataLabs" appears.
2. Start the app from the Start menu. PASS if the window opens with the title "Untitled – Archos DataLabs" and the ribbon is visible.
3. Help tab > Reference > About shows "Version <version>", the same version as in the installer's file name.

## Use

4. File tab > Project > New Project (an empty project in a new folder): add an entity, an attribute, a second entity and a relationship, save (Ctrl+S), close the app, start it again and use Open Project on the `.adlproj` file in that folder. PASS if everything is back.
5. Close the app and double-click the `.adlproj` file in Explorer. PASS if it opens the app with that project (a second window is acceptable when the app is already running: a known limit).
6. File tab > Export > Build Database Script: build a SQL script for any platform; PASS if the script text appears and saves.
7. A report: Tools tab > Generate Reports to a folder; PASS if the report writes, and the "Open the report now?" prompt opens it in your own program only when you answer Open.

## Live databases (only the ones you have)

8. Tools tab > Reverse Engineer against a reachable PostgreSQL, MySQL, SQL Server or Oracle: the schema list loads, Import brings in tables, a wrong password shows a message that does not contain the password. Note the server and version.
9. SQL Server with Windows (NTLM) authentication, if you have a domain SQL Server: choose "Windows (NTLM) - not verified", enter domain, user, password. PASS if it connects. This is the one path that was never verified anywhere.
10. Tick "Remember password in the OS keyring", import, close the app, reopen and import again with a blank password. PASS if it connects (this uses the Windows credential store through the app's safe storage).
11. A server that is not on this machine and offers no TLS: with "No encryption" unticked the connection must stop with "does not offer TLS: tick No encryption"; ticking it must connect with the plain-connection notice.

## Silent install and uninstall

12. From a Command Prompt: `"Archos-DataLabs-<version>_windows-client.exe" /S`. PASS if it returns without a window and the app is installed. (Under Wine without the stub workaround this exits with code 2; on Windows the real check should pass.)
13. Uninstall from Settings > Apps (or the uninstaller in the install folder). PASS if the program, the Start-menu entry and the file association are removed. Your saved projects are not deleted.

If step 1, 2 or 12 fails, send the exact error text and the installer's own log (`%TEMP%` has `nsis*.log` files, if any) before anything else.
