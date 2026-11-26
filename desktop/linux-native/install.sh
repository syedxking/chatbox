#!/usr/bin/env bash
# ChatBox — per-user installer (no root needed).
# Copies the app into ~/.local, then adds an app-menu entry and a desktop icon.

set -eu

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$HOME/.local/opt/chatbox"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"
ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"

if [ ! -f "$HERE/opt/chatbox/chatbox" ]; then
  echo "Run this from the extracted ChatBox folder (install.sh is missing next to opt/)." >&2
  exit 1
fi

mkdir -p "$APP_DIR" "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"
cp -r "$HERE/opt/chatbox/." "$APP_DIR/"
chmod +x "$APP_DIR/chatbox"
ln -sf "$APP_DIR/chatbox" "$BIN_DIR/chatbox"
cp "$HERE/usr/share/icons/hicolor/512x512/apps/chatbox.png" "$ICON_DIR/chatbox.png"

cat > "$APPS_DIR/chatbox.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Version=1.0
Name=ChatBox
GenericName=Messenger
Comment=Private messaging for friends and groups
Exec=$APP_DIR/chatbox %U
Icon=$ICON_DIR/chatbox.png
Terminal=false
Categories=Network;Chat;InstantMessaging;
Keywords=chat;messenger;chatbox;
StartupWMClass=ChatBox
StartupNotify=true
DESKTOP
chmod +x "$APPS_DIR/chatbox.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
fi

# Desktop shortcut, if the user has a Desktop folder.
if [ -d "$DESKTOP_DIR" ]; then
  cp "$APPS_DIR/chatbox.desktop" "$DESKTOP_DIR/chatbox.desktop"
  chmod +x "$DESKTOP_DIR/chatbox.desktop"
  gio set "$DESKTOP_DIR/chatbox.desktop" metadata::trusted true >/dev/null 2>&1 || true
fi

echo "ChatBox installed."
echo "  launcher : $APP_DIR/chatbox   (also on PATH as: chatbox)"
echo "  menu     : app menu -> ChatBox"
[ -d "$DESKTOP_DIR" ] && echo "  desktop  : $DESKTOP_DIR/chatbox.desktop"
echo
echo "Sign in with the same account you use at https://saschatbox.web.app"
