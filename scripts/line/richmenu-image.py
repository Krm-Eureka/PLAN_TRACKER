"""Generate the LINE rich menu image (2500x1686) for Eureka Dept Plan.

Layout (matches scripts/line/richmenu.json):
  top row:    [ แจ้งปัญหา (wide) ][ งานของฉัน ][ ปัญหาของฉัน ]
  bottom row: [ สรุปปัญหา ][ เปิดเว็บ ][ ช่วยเหลือ ]
Usage: python scripts/line/richmenu-image.py  -> scripts/line/richmenu.png
"""
import os
from PIL import Image, ImageDraw, ImageFont

W, H = 2500, 1686
HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = r"C:\Windows\Fonts"
BOLD = os.path.join(FONT_DIR, "leelawdb.ttf")
REG = os.path.join(FONT_DIR, "leelawad.ttf")

NAVY = (30, 41, 59)
NAVY_2 = (51, 65, 85)
EMERALD = (5, 150, 105)
WHITE = (255, 255, 255)
SUB = (203, 213, 225)

TILES = [
    # (x, y, w, h, title, subtitle, color)
    (0, 0, 1250, 843, "แจ้งปัญหา", "พิมพ์หรือพูด รหัสโปรเจกต์ + ปัญหา", EMERALD),
    (1250, 0, 625, 843, "งานของฉัน", "ดู / อัปเดตสถานะ", NAVY),
    (1875, 0, 625, 843, "ปัญหาของฉัน", "5 วันล่าสุด + ที่ค้าง", NAVY_2),
    (0, 843, 834, 843, "สรุปปัญหา", "ภาพรวมวันนี้", NAVY_2),
    (834, 843, 833, 843, "เปิดเว็บ", "Project Tracker", NAVY),
    (1667, 843, 833, 843, "ช่วยเหลือ", "คำสั่งทั้งหมด", NAVY_2),
]


def draw_icon(d: ImageDraw.ImageDraw, kind: str, cx: int, cy: int, s: int, color):
    """Simple line icons drawn with PIL primitives."""
    w = max(10, s // 9)
    if kind == "แจ้งปัญหา":  # warning triangle
        pts = [(cx, cy - s // 2), (cx + s // 2, cy + s // 2 - s // 8), (cx - s // 2, cy + s // 2 - s // 8)]
        d.polygon(pts, outline=color, width=w)
        d.line([(cx, cy - s // 8), (cx, cy + s // 10)], fill=color, width=w)
        d.ellipse([cx - w // 2 - 2, cy + s // 5 - w // 2 - 2, cx + w // 2 + 2, cy + s // 5 + w // 2 + 2], fill=color)
    elif kind == "งานของฉัน":  # checklist
        for i in range(3):
            y = cy - s // 3 + i * s // 3
            d.rectangle([cx - s // 2, y - s // 10, cx - s // 2 + s // 5, y + s // 10], outline=color, width=w // 2 + 2)
            d.line([(cx - s // 5, y), (cx + s // 2, y)], fill=color, width=w)
    elif kind == "ปัญหาของฉัน":  # list with dot
        d.rounded_rectangle([cx - s // 2, cy - s // 2, cx + s // 2, cy + s // 2], radius=s // 8, outline=color, width=w)
        for i in range(3):
            y = cy - s // 4 + i * s // 4
            d.line([(cx - s // 4, y), (cx + s // 3, y)], fill=color, width=w // 2 + 2)
    elif kind == "สรุปปัญหา":  # bar chart
        for i, hgt in enumerate([0.45, 0.8, 0.6]):
            x = cx - s // 2 + i * s // 3 + s // 18
            d.rectangle([x, cy + s // 2 - int(s * hgt), x + s // 4, cy + s // 2], fill=color)
    elif kind == "เปิดเว็บ":  # globe
        d.ellipse([cx - s // 2, cy - s // 2, cx + s // 2, cy + s // 2], outline=color, width=w)
        d.ellipse([cx - s // 5, cy - s // 2, cx + s // 5, cy + s // 2], outline=color, width=w // 2 + 2)
        d.line([(cx - s // 2, cy), (cx + s // 2, cy)], fill=color, width=w // 2 + 2)
    elif kind == "ช่วยเหลือ":  # question mark in circle
        d.ellipse([cx - s // 2, cy - s // 2, cx + s // 2, cy + s // 2], outline=color, width=w)
        f = ImageFont.truetype(BOLD, int(s * 0.7))
        d.text((cx, cy + s // 20), "?", font=f, fill=color, anchor="mm")


def main():
    img = Image.new("RGB", (W, H), NAVY)
    d = ImageDraw.Draw(img)
    for x, y, w, h, title, sub, color in TILES:
        d.rectangle([x, y, x + w, y + h], fill=color)
        d.rectangle([x, y, x + w, y + h], outline=(15, 23, 42), width=6)
        big = w >= 1200
        icon = 260 if big else 200
        cy = y + h // 2 - (60 if big else 70)
        draw_icon(d, title, x + w // 2, cy - icon // 4, icon, WHITE)
        size = 150 if big else 110
        tf = ImageFont.truetype(BOLD, size)
        while d.textlength(title, font=tf) > w - 90 and size > 60:
            size -= 4
            tf = ImageFont.truetype(BOLD, size)
        sf = ImageFont.truetype(REG, 70 if big else 56)
        ty = cy + icon // 2 + (110 if big else 90)
        d.text((x + w // 2, ty), title, font=tf, fill=WHITE, anchor="mm")
        d.text((x + w // 2, ty + (125 if big else 100)), sub, font=sf, fill=SUB if color != EMERALD else (220, 252, 231), anchor="mm")
    out = os.path.join(HERE, "richmenu.png")
    img.save(out, optimize=True)
    print(out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
