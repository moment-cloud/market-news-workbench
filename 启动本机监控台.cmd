@echo off
node "%~dp0server\launch.cjs"
if errorlevel 1 pause
