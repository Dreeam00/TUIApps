@echo off
:loop
node "%~dp0index.js" %1
ver >nul
choice /c 1X /n /m "Press 1 to restart, any other key to exit"
if errorlevel 2 (
    exit
)
if errorlevel 1 goto loop
