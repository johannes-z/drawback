---
'@drawback/fonts': major
'@drawback/core': minor
'@drawback/ui': minor
---

Width-matched default fonts and a font picker.

- `core.hand` is now Architects Daughter and `core.mono` is Inconsolata. Both match Inter's average width, so switching fonts keeps a text's size. Hosts that pass `files` to `registerDefaultFonts` must map the new files (`DEFAULT_FONT_FILES`).
- `extraFonts()` / `registerExtraFonts()` add Caveat (now `fonts.caveat`), Lora and Shantell Sans.
- `FontDescriptor` takes an optional `label` and `category`, and `fonts.used()` lists the document's fonts.
- Text properties: text color comes first. Font family is a radio group of hand-drawn, normal and code plus a searchable `FontPicker` for every registered font, and font size uses S/M/L/XL buttons (`ChoiceOption.glyph`).
