# Noto Sans SC

The PDF exporters embed only the glyphs used by each document. The bundled source for subsetting is a static regular instance with BMP coverage for the existing two-byte PDF character codes. It is distributed under the [SIL Open Font License](OFL.txt).

[Google Fonts upstream](https://github.com/google/fonts/tree/main/ofl/notosanssc) file NotoSansSC[wght].ttf has SHA-256 `a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da`. Build with fontTools 4.69.1.

```
fonttools varLib.instancer 'NotoSansSC[wght].ttf' wght=400 --update-name-table -o Regular.ttf
pyftsubset Regular.ttf --unicodes='U+0000-FFFF' --no-hinting --no-symbol-cmap --layout-features='' --output-file=NotoSansSC-Regular.ttf
```

Remove unused format 14 variation sequences from the final cmap with fontTools. The PDF writer maps one BMP code unit per CID.
