# Сторонние ресурсы

## Модели

| Файл | Модель | Автор | Лицензия | Источник |
|---|---|---|---|---|
| `deagle.glb` | Rigged Desert Eagle | PuKkBuMXDD | Creative Commons Attribution (CC BY) | https://poly.pizza/m/e9k4dwOzCX |
| `deagle_mag.glb` | Desert Eagle (используется только магазин) | AdamKokrito | Creative Commons Attribution (CC BY) | https://poly.pizza/m/5HnKjrbxUx |
| `glock19.glb` | Rigged Glock 19 | PuKkBuMXDD | Creative Commons Attribution (CC BY) | https://poly.pizza/m/gDhOo5jkNX |
| `revolver.glb` | Revolver | austincford | Creative Commons Attribution (CC BY) | https://poly.pizza/m/AnsEmKwuu7 |
| `fiveseven.glb` | low-poly FN Five-seveN | DU1701 | CC Attribution | https://sketchfab.com/3d-models/none-3b8946ad91194360ad4189a1df76b968 |
| `ak.glb` | Low-Poly AK-102 | notcplkerry | CC Attribution | https://sketchfab.com/3d-models/none-bb1f3e1f66e24599a72192eed0de7ca8 |
| `ar15.glb` | Low-Poly HK416 | TastyTony | CC Attribution | https://sketchfab.com/3d-models/none-059e968f6f764357880807c62c117ab7 |

Файлы моделей не изменялись. В игре посадка, масштаб, параметры материалов и анимации частей задаются кодом;
модель на костях (HK416) при загрузке разбирается на детали, выставочные патроны и запасной магазин скрываются. Патроны, гильзы и спидлоадер строятся кодом (`js/cartridge.js`, `js/weapons.js`).

## Звуки (`sounds/`, всё CC0)

| Файлы | Набор | Автор | Источник |
|---|---|---|---|
| `shot_*` | The Free Firearm Sound Library: 1917 (Desert Eagle, револьвер), 1911 (Glock), Ruger Mark III (Five-seveN), AK-47 (AK-102), AR-15 (HK416) | Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney | https://opengameart.org/content/the-free-firearm-sound-library |
| `mag_out`, `mag_in`, `slide_back`, `slide_fwd` | Handgun Reload Sound Effect | zer0_sol | https://opengameart.org/content/handgun-reload-sound-effect |
| `lock`, `dry` | Gun Reload Sound Effects | BMacZero | https://opengameart.org/content/gun-reload-sound-effects |
| `casing_*`, `plate_*`, `wood_*`, `dispense` | 100 CC0 metal and wood SFX | rubberduck | https://opengameart.org/content/100-cc0-metal-and-wood-sfx |
| `bell*`, `gong`, `explosion`, `click`, `tick` | 100 CC0 SFX | rubberduck | https://opengameart.org/content/100-cc0-sfx |

Записи обрезаны, сведены в моно и нормализованы. У выстрелов убрано эхо полигона, усилены низы, добавлено мягкое насыщение; эхо тира накладывает `lib/reverb.js`. Оружия из игры в записях чаще всего нет — взяты близкие по характеру образцы.

## Код

`vendor/loaders/GLTFLoader.js` и `vendor/utils/BufferGeometryUtils.js` — из three.js r160 (лицензия — `vendor/THREE_LICENSE`).
