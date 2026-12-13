# Сторонние ресурсы

## Модели

| Файл | Модель | Автор | Лицензия | Источник |
|---|---|---|---|---|
| `deagle.glb` | Rigged Desert Eagle | PuKkBuMXDD | Creative Commons Attribution (CC BY) | https://poly.pizza/m/e9k4dwOzCX |
| `deagle_mag.glb` | Desert Eagle (используется только магазин) | AdamKokrito | Creative Commons Attribution (CC BY) | https://poly.pizza/m/5HnKjrbxUx |
| `glock19.glb` | Rigged Glock 19 | PuKkBuMXDD | Creative Commons Attribution (CC BY) | https://poly.pizza/m/gDhOo5jkNX |

Файлы моделей не изменялись. В игре посадка, масштаб, параметры материалов и анимации частей задаются кодом.
Патроны и гильзы строятся кодом по размерам .50 AE и 9×19 (`js/cartridge.js`).

## Звуки (`sounds/`, всё CC0)

| Файлы | Набор | Автор | Источник |
|---|---|---|---|
| `shot_45_*`, `shot_9_*` | The Free Firearm Sound Library (записи пистолета 1911 и револьвера 1917, оба .45) | Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney | https://opengameart.org/content/the-free-firearm-sound-library |
| `mag_out`, `mag_in`, `slide_back`, `slide_fwd` | Handgun Reload Sound Effect | zer0_sol | https://opengameart.org/content/handgun-reload-sound-effect |
| `lock`, `dry` | Gun Reload Sound Effects | BMacZero | https://opengameart.org/content/gun-reload-sound-effects |
| `casing_*`, `plate_*`, `wood_*`, `dispense` | 100 CC0 metal and wood SFX | rubberduck | https://opengameart.org/content/100-cc0-metal-and-wood-sfx |
| `bell*`, `gong`, `explosion`, `click`, `tick` | 100 CC0 SFX | rubberduck | https://opengameart.org/content/100-cc0-sfx |

Записи перезарядки обрезаны, сведены в моно и нормализованы. Выстрелы сведены из нескольких дублей: наложение, усиление низов и мягкое насыщение, 48 кГц.
Записей именно Desert Eagle и Glock в этих выстрелах нет: для Desert Eagle взят калибр .45 с пониженной скоростью, для Glock — он же с повышенной.

## Код

`vendor/loaders/GLTFLoader.js` и `vendor/utils/BufferGeometryUtils.js` — из three.js r160 (лицензия — `vendor/THREE_LICENSE`).
