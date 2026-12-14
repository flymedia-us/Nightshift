#!/bin/bash
# 刷新本测试版在当前用户下的注册信息，不修改 Safari 安全设置。
set -eu

app='/Applications/Nightshift.app'
extension="$app/Contents/PlugIns/Nightshift Extension.appex"
registrar='/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

if [[ ! -d "$app" || ! -d "$extension" ]]; then
    printf '%s\n' '请先把新的 Nightshift.app 放入“应用程序”文件夹，再运行此修复脚本。' >&2
    exit 1
fi

for bundle in "$app" "$extension"; do
    signature=$(/usr/bin/codesign -dv --verbose=2 "$bundle" 2>&1)
    if [[ "$signature" != *'Signature=adhoc'* ]]; then
        printf '%s\n' '此修复脚本仅适用于未签名的 Nightshift 测试版。已安装的应用使用了其他签名。' >&2
        exit 1
    fi
done
/usr/bin/codesign --verify --deep --strict "$app"

"$registrar" -f "$app"
/usr/bin/pluginkit -r "$extension" >/dev/null 2>&1 || true
/usr/bin/pluginkit -a "$extension"

printf '%s\n' 'Nightshift 注册信息已刷新。' '请保持 Safari 打开并开启“允许未签名的扩展”，然后在 Nightshift 中点按“打开 Safari 扩展设置”。'
