# ラベルプリンター

MakeID L1（L1-300）用のラベル作成・印刷アプリです。ブラウザーだけで動き、サーバーは不要です。
USB（WebUSB）または Bluetooth（Web Bluetooth）でプリンターに直接送ります。

**https://masahirotanaka.github.io/label-printer/**

- 新しく作成 / テンプレートから作成 / 過去の作成を再利用
- 文字（Google Fonts の日本語フォントや端末のフォント）、絵文字、Material Symbols アイコン、画像
- ドラッグで移動・拡大縮小、右端の取っ手でラベルの長さ変更、複数選択して整列・等間隔配置
- `{date}` などの日付の差し込み、白抜き、枠、部数と切り取り線
- PWA としてインストールでき、オフラインでも使えます（フォントは一度使うとキャッシュされます）
- 作ったラベルはブラウザー内（IndexedDB）に保存されます。「過去の作成」からバックアップ・読み込みができます

## 対応環境

| 環境 | USB | Bluetooth |
|---|---|---|
| Chrome / Edge（Linux） | ○（下の設定が必要） | ○ |
| Chrome / Edge（macOS） | ○ | ○ |
| Chrome / Edge（Windows） | WinUSB ドライバーへの差し替えが必要 | ○ |
| Chrome（Android） | ○ | ○ |
| Safari / iOS / Firefox | × | × |

## Linux で Bluetooth を使う設定

Linux 版の Chrome / Edge では Web Bluetooth が既定で無効です。
`chrome://flags/#enable-web-bluetooth` を **Enabled** にしてブラウザーを再起動してください。

## Linux で USB を使う設定

カーネルの `usblp` ドライバーがプリンターを掴むため、そのままではブラウザーから使えません。
この機種だけ `usblp` から外し、ログイン中のユーザーが使えるようにする udev ルールを入れます。

```sh
sudo tee /etc/udev/rules.d/70-makeid-l1.rules >/dev/null <<'EOF'
# MakeID L1 (USB 09c5:0200, PeriPage OEM): use from the browser (WebUSB) instead of usblp
SUBSYSTEM=="usb", ATTR{idVendor}=="09c5", ATTR{idProduct}=="0200", TAG+="uaccess"
ACTION=="bind", SUBSYSTEM=="usb", DRIVER=="usblp", ATTRS{idVendor}=="09c5", ATTRS{idProduct}=="0200", RUN+="/bin/sh -c 'echo -n %k > /sys/bus/usb/drivers/usblp/unbind'"
EOF
sudo udevadm control --reload
```

その後プリンターの USB を挿し直します。

## プリンターについて

通信内容の調べ方と参考にしたプロジェクトは [docs/protocol.md](docs/protocol.md) にあります。

## 開発

ビルドは不要です。静的ファイルをそのまま配信します。

```sh
python3 -m http.server 8000
# http://localhost:8000/ を Chrome で開く（localhost は WebUSB / Web Bluetooth が使えます）
```

アイコン名の一覧 `data/material-symbols.json` は
[google/material-design-icons](https://github.com/google/material-design-icons)（Apache License 2.0）の codepoints から作成しています。
