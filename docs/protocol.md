# MakeID L1 (L1-300) の通信

確認した個体: モデル `L1-300`、ファームウェア `V1.08HH`、300 dpi、ヘッド 144 ドット（約 12.2 mm）。
中身は PeriPage の OEM で、USB では `09c5:0200`、IEEE 1284 ID は `MFG:PeriPage;CMD:XPP,XL;MDL:A6;`。

MakeID の L1 には、ここで扱う **FF00 系** とは別に、L1-C や E1 が使う **ABF0 系**（`0x66` フレーム、LZO 圧縮）があります。
こちらの機種には ABF0 系のコマンドは通じません。

## 接続

- USB: プリンタークラス（7/1/2）。バルク OUT がエンドポイント 2、バルク IN がエンドポイント 1。
- Bluetooth LE: サービス `FF00`
  - `FF02` 書き込み（応答なし）。送信はすべてここに書きます
  - `FF01` 通知: コマンドへの応答（`OK`、型番、`AA` など）
  - `FF03` 通知: 送信量の制御。`01 n` で n パケット分の送信許可、`02 lo hi` で MTU

USB と Bluetooth で同じコマンドが使えます。

## コマンド

| バイト列 | 内容 |
|---|---|
| `10 FF 20 F0` | 型番（`L1-300`） |
| `10 FF 20 F1` | ファームウェア（`V1.08HH`） |
| `10 FF 20 F2` | シリアル番号 |
| `10 FF 40` | 状態 |
| `10 FF 50 F1` | 電池（`00 63` = 99%） |
| `10 FF FE 01` | セッション開始（画像ごとにも送る） |
| `10 FF 10 00 D` | 濃さ 0〜2。`OK` が返る |
| `1D 76 30 00 xL xH yL yH` + データ | ラスター画像。x = 1 行のバイト数（18）、y = 行数。MSB が先 |
| `1B 4A n` | n ドット送る |
| `10 FF FE 45` | セッション終了。印刷が終わると `AA` が返る |

## 印刷の手順

1. 型番・ファームウェア・シリアル・状態・電池を問い合わせる（Bluetooth では必須とされている）
2. `10 FF FE 01`、`10 FF 10 00 D` を送り、`OK` を待つ
3. 画像ごとに `10 FF FE 01` + `1D 76 30 00 …` + データ
4. `1B 4A n` でカッターまで送る
5. `10 FF FE 45` を送り、`AA` を待つ

開始（2）と終了（5）を省くと何も印刷されません。

## 参考

- [opendle/labelmaker-universal](https://github.com/opendle/labelmaker-universal) の `docs/protocol-research/makeid-models.md`
- [thomashermine/makeid-labelprinter-l1-bluetooth](https://github.com/thomashermine/makeid-labelprinter-l1-bluetooth)
