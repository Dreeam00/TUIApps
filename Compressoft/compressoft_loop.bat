@echo off
:loop
node index.js
if %errorlevel% neq 0 (
    echo Compressoft crashed. Restarting...
    pause
    goto loop
)
echo Compressoft closed.
pause
