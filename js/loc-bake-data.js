// Сгенерировано (рендер локаций в Blender): id карты -> папка images/loc/<dir>/
// (<cx>_<cy>.webp — земля, o_<cx>_<cy>.webp — кроны и верх скал поверх героев,
// lo.webp — вся карта мелко, meta.json — огни и список кусков крон).
// id = FNV-1a от RLE местности (+ «a» у Бездны) или «g» + FNV-1a сетки + «:» + оформление.
// Нет записи — карта рисуется кодом, как раньше (js/loc-bake.js).
const LOC_BAKE = {"04b9d555": {"base": "#61717e", "dir": "farmZone", "fx": "snow", "h": 64, "tint": "e2ecff", "v": 3, "w": 64, "water": "ice"}, "08508e8d": {"base": "#37190b", "dir": "bottom", "fx": "embers", "h": 136, "tint": "ffdcc6", "v": 1, "w": 92, "water": "lava"}, "265ccb1a": {"base": "#221b1e", "dir": "dungeon", "fx": "embers", "h": 84, "tint": "ffe0cc", "v": 3, "w": 84, "water": "lava"}, "4f124f1d": {"base": "#430d06", "dir": "right", "fx": "embers", "h": 136, "tint": "ffd6d0", "v": 1, "w": 92, "water": "lava"}, "5c92ec3c": {"base": "#b18a60", "dir": "top", "fx": "dust", "h": 136, "tint": "fff2dc", "v": 1, "w": 92, "water": "oasis"}, "ce7ea7a7": {"base": "#1a2410", "dir": "left", "fx": "flies", "h": 136, "tint": "e6f0e2", "v": 1, "w": 92, "water": "water"}};
