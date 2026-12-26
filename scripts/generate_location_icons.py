#!/usr/bin/env python3
"""
現在地アイコン用の透過 PNG を生成する。

生成する画像:
- `user-dot.png`   (128x128) … 通常時の中心ドット (淡い水色の輪 + 白の円 + iOS ブルー)
- `user-beam.png`  (256x256) … 通常時の扇形方向ビーム (グラデーションフェード)
- `nav-arrow.png`  (128x128) … ルート案内中の矢じり (青いシェブロンのみ・背景透過)
                                (白い円形台座は JS 側の `View` で描くため画像には含めない)

すべて **4 倍サイズで描画してから `Image.LANCZOS` で縮小** するため、
エッジが滑らか (アンチエイリアス) になる。

使い方:
    python3 scripts/generate_location_icons.py
"""

from __future__ import annotations

import math
import os
from typing import Tuple

from PIL import Image, ImageDraw

# ---------------------------------------------------------------------------
# 定数
# ---------------------------------------------------------------------------

# 出力先 (プロジェクトルートからの相対パス)
OUTPUT_DIR = os.path.join("assets", "images")

# 抗エイリアス用のスーパーサンプリング倍率
SS = 4  # supersampling factor

# 色は sRGB の 0-255 で扱う
IOS_BLUE = (0, 122, 255)

RGB = Tuple[int, int, int]
RGBA = Tuple[int, int, int, int]


def _rgba(color: RGB, alpha: float) -> RGBA:
    """RGB 色に 0-1 の不透明度を付けて RGBA にする。"""
    a = max(0, min(255, int(round(alpha * 255))))
    return (color[0], color[1], color[2], a)


# ---------------------------------------------------------------------------
# 1. user-dot.png
# ---------------------------------------------------------------------------


def generate_user_dot(size: int = 128) -> Image.Image:
    """
    通常時の中心ドット。

    - 直径 120px の淡い水色半透明円 (`rgba(0, 122, 255, 0.16)`)
    - その中心に直径 68px の純白円 (`#FFFFFF`)
    - さらにその中心に直径 50px の鮮やかな iOS ブルー円 (`#007AFF`)
    """
    big = size * SS
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)

    center = big / 2

    # 外側: 淡い水色半透明円 (直径 120px)
    halo_r = 120 * SS / 2 / 4 * 4 / 4  # 120px を big 基準へ
    halo_r = 120 / 128 * big / 2
    draw.ellipse(
        [center - halo_r, center - halo_r, center + halo_r, center + halo_r],
        fill=_rgba(IOS_BLUE, 0.16),
    )

    # 中央: 純白の円 (直径 68px)
    white_r = 68 / 128 * big / 2
    draw.ellipse(
        [center - white_r, center - white_r, center + white_r, center + white_r],
        fill=(255, 255, 255, 255),
    )

    # 最中心: iOS ブルーの円 (直径 50px)
    blue_r = 50 / 128 * big / 2
    draw.ellipse(
        [center - blue_r, center - blue_r, center + blue_r, center + blue_r],
        fill=_rgba(IOS_BLUE, 1.0),
    )

    return canvas.resize((size, size), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 2. user-beam.png
# ---------------------------------------------------------------------------


def generate_user_beam(size: int = 256) -> Image.Image:
    """
    通常時の扇形方向ビーム。

    - 画像の中心 (128, 128) を頂点 (扇の要) とする
    - 真上 (0 度方向) を中心に左右へ広がる扇形 (中心角 75 度、半径 115px)
    - 頂点付近はやや濃い半透明ブルー (`rgba(0, 122, 255, 0.35)`)
      から外側に向かって透明 (`rgba(0, 122, 255, 0.0)`) へ滑らかにフェード

    ピクセル単位で「距離」と「中心からの角度」を計算して塗るので、
    頂点・外縁ともに完全に正確な円弧になり、左右も厳密に一致する。
    """
    big = size * SS
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))

    center_x = big / 2
    center_y = big / 2

    # 128px 基準の半径 115px を big 基準へ換算する
    radius = 115 / 128 * (big / 2)

    # 半中心角 = 75 / 2 = 37.5 度。真上 (0 度) を中心にする。
    half_angle = math.radians(75 / 2)

    pixels = canvas.load()

    for y in range(big):
        dy = y - center_y
        for x in range(big):
            dx = x - center_x

            dist = math.hypot(dx, dy)
            if dist <= 0 or dist > radius:
                continue

            # 真上 (0 度) からの角度差。-180〜180 に正規化する。
            angle = math.degrees(math.atan2(dx, -dy))
            if angle > 180:
                angle -= 360
            if angle < -180:
                angle += 360

            # 扇形の外側 (中心角 75 度より外) は描かない
            if abs(angle) > 75 / 2:
                continue

            # 半径方向のグラデーション: 頂点 (0) で 0.35 → 外縁 (1) で 0.0
            t = dist / radius
            alpha = 0.35 * (1.0 - t) ** 1.35

            # 中心付近はフルサイズ、外縁は細くfeasible な扇形にするため、
            # 角度はそのまま使う (縁の硬さはradially ではなく角度で決まる)
            pixels[x, y] = _rgba(IOS_BLUE, alpha)

    return canvas.resize((size, size), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 3. nav-arrow.png
# ---------------------------------------------------------------------------


def generate_nav_arrow(size: int = 128) -> Image.Image:
    """
    ルート案内中・デモ中の矢じり (シェブロンのみ・背景透過)。

    - **白い円形台座は含まない** (JS 側の `View` が描くため)。
      画像に台座を含めると、台座の縁がリサンプルされて歪む原因になる。
    - 上向き (0 度方向) の左右対称なシャープな青い矢じり
      (上頂点が鋭く尖り、下部中央が浅い V 字に切れ込んだシェブロン型)
    - 色は縦方向グラデーション `#0044FF` (上) 〜 `#1A75FF` (下)

    128px キャンバスの中央付近 (シェブロン外接矩形 36..92 x 18..96) に描くので、
    JS 側で 24x24 に縮小表示しても輪郭が滑らかに保たれる。
    """
    big = size * SS
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))

    # --- 矢じり (シェブロン) のパス ---
    # 128px 基準の座標:
    #   上頂点 (64, 18) … 鋭く尖った頂点
    #   右下 (92, 96)
    #   V 字の谷 (64, 80) … 下部中央の浅い切れ込み
    #   左下 (36, 96)
    #
    # 中心軸 x = 64 を基準に左右の点を対で定義することで、
    # 左右が完全に一致する (非対称は 1px 未満のラスタライズ誤差のみ)。
    scale = big / 128
    axis_x = 64 * scale

    def _sym(dx: float, y: float) -> tuple[float, float]:
        """中心軸から dx だけ離れた点 (y は 128px 基準)。"""
        return (axis_x + dx * scale, y * scale)

    top = (axis_x, 18 * scale)
    right_bottom = _sym(28, 96)
    notch = (axis_x, 80 * scale)
    left_bottom = _sym(-28, 96)

    # --- 縦方向グラデーション (1px 高さの行を big 行に伸ばす) ---
    top_color = (0x00, 0x44, 0xFF)
    bottom_color = (0x1A, 0x75, 0xFF)
    y_start = top[1]
    y_end = right_bottom[1]
    span = max(1.0, y_end - y_start)

    grad_full = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    grad_pixels = grad_full.load()
    for y in range(big):
        t = max(0.0, min(1.0, (y - y_start) / span))
        color = (
            int(round(top_color[0] + (bottom_color[0] - top_color[0]) * t)),
            int(round(top_color[1] + (bottom_color[1] - top_color[1]) * t)),
            int(round(top_color[2] + (bottom_color[2] - top_color[2]) * t)),
            255,
        )
        for x in range(big):
            grad_pixels[x, y] = color

    # --- シェブロンのマスク ---
    mask = Image.new("L", (big, big), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.polygon([top, right_bottom, notch, left_bottom], fill=255)

    # --- グラデーション × マスク ---
    arrow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    arrow.paste(grad_full, (0, 0), mask)

    return arrow.resize((size, size), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 実行
# ---------------------------------------------------------------------------


def main() -> None:
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    targets = (
        ("user-dot.png", generate_user_dot),
        ("user-beam.png", generate_user_beam),
        ("nav-arrow.png", generate_nav_arrow),
    )

    for filename, factory in targets:
        image = factory()
        path = os.path.join(OUTPUT_DIR, filename)
        image.save(path, "PNG", optimize=True)
        print(f"生成しました: {path} ({image.width}x{image.height})")


if __name__ == "__main__":
    main()
