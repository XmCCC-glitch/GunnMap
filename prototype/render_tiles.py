"""Bake the four camera images for each walkable tile into the offline demo."""

from base64 import b64encode
from io import BytesIO
import json
from pathlib import Path
import re

import numpy as np
from PIL import Image


DEMO = Path(__file__).with_name("GunnMap Demo.html")
WALL_HEIGHT = 3.13


def read_block(html, name):
    match = re.search(rf'<script id="{name}" type="application/json">(.*?)</script>', html, re.S)
    return json.loads(match.group(1))


def walls_for(layout, rooms):
    size = layout["size"]
    directions = np.array(layout["directions"], dtype=float)
    by_door = {(room["tile"], room["side"]): room for room in rooms}
    occupied = {tuple(tile["grid"]) for tile in layout["tiles"].values()}
    walls = []
    for name, tile in layout["tiles"].items():
        center = np.array(tile["grid"]) * size
        for side, outward in enumerate(directions):
            neighbor = tuple(np.array(tile["grid"]) + outward)
            if neighbor in occupied:
                continue
            tangent = np.array([-outward[1], outward[0]])
            origin = center + (outward - tangent) * size / 2
            walls.append((origin, tangent, outward, by_door.get((name, side))))
    return walls


def depth_to_walls(eye, rays, walls, size):
    depth = np.full(len(rays), np.inf)
    wall_id = np.full(len(rays), -1)
    wall_u = np.zeros(len(rays))
    for i, (origin, tangent, normal, _) in enumerate(walls):
        across = rays @ normal
        hits = np.divide((origin - eye) @ normal, across, out=np.full(len(rays), -1.0), where=abs(across) > 1e-7)
        u = ((eye - origin) @ tangent) + hits * (rays @ tangent)
        take = (hits > .02) & (hits < depth) & (u >= -1e-5) & (u <= size + 1e-5)
        depth[take], wall_id[take], wall_u[take] = hits[take], i, u[take]
    return depth, wall_id, wall_u


def grain(x, z, scale, salt=0):
    cell = np.floor(x * scale) * 12.9898 + np.floor(z * scale) * 78.233 + salt
    value = np.sin(cell) * 43758.5453
    return value - np.floor(value) - .5


def material(base, brightness, tone=(0, 0, 0)):
    return np.array(base)[None, None, :] * brightness[..., None] + np.array(tone)[None, None, :]


def surfaces(x, z, depth, layout):
    # The ceiling and floor are two horizontal planes in the same world as the walls.
    size = layout["size"]
    gx = x + size / 2
    gz = z + size / 2
    tx = np.mod(gx, size) - size / 2
    tz = np.mod(gz, size) - size / 2
    occupied = np.zeros(x.shape, dtype=bool)
    near_wall = np.full(x.shape, size / 2)
    keys = {tuple(tile["grid"]) for tile in layout["tiles"].values()}
    for tile in layout["tiles"].values():
        col, row = tile["grid"]
        here = (np.floor(gx / size) == col) & (np.floor(gz / size) == row)
        occupied |= here
        for dx, dz in layout["directions"]:
            if (col + dx, row + dz) not in keys:
                dist = size / 2 - dx * tx - dz * tz
                near_wall[here] = np.minimum(near_wall[here], dist[here])

    noise = grain(x, z, 45) * .055 + grain(x, z, 170, 84) * .09 + grain(x, z, 6, 41) * .021
    fade = np.clip(depth / 22, 0, 1)
    pools = np.exp(-(tx * tx + tz * tz) * .66)
    light = .90 + .035 * pools - .09 * np.exp(-near_wall * 4)
    floor = material((170, 169, 163), light + noise, (3, 4, 5))
    grout = (abs(np.mod(gx, .57) - .285) > .282) | (abs(np.mod(gz, .57) - .285) > .282)
    floor *= (1 - .06 * grout * (1 - fade))[..., None]
    floor += (11 * np.exp(-tx * tx * 3.1) * np.exp(-tz * tz * 4.5))[..., None]

    ceiling = material((218, 219, 214), .88 + .09 * pools + grain(x, z, 115, 2) * .026)
    panels = (np.mod(gx, .61) < .012) | (np.mod(gz, .61) < .012)
    ceiling *= (1 - .11 * panels * (1 - fade))[..., None]
    rim = (abs(tx) < .28) & (abs(tz) < .67)
    diffuser = (abs(tx) < .232) & (abs(tz) < .60)
    ceiling[rim & occupied] = (150, 155, 156)
    ceiling[diffuser & occupied] = (253, 248, 229)
    return floor, ceiling


def paint_walls(world_y, u, wall_id, depth, walls):
    U = np.broadcast_to(u[None, :], world_y.shape)
    occ = np.exp(-np.minimum(U, 4 - U) * 5) * .07 + np.exp(-np.maximum(world_y, 0) * 2) * .06
    low_light = .96 - occ - .15 * np.clip(depth / 17, 0, 1)
    blocks = (np.mod(world_y, .27) < .006) | (np.mod(U + np.floor(world_y / .27) * .24, .48) < .007)
    brightness = low_light - .03 * blocks + grain(U, world_y, 125) * .025
    painted = material((215, 215, 206), brightness)
    lower_wall = world_y < .72
    painted[lower_wall] *= (.94, .96, .99)
    painted[(world_y >= .717) & (world_y < .748)] *= .88
    painted[world_y < .095] = (83, 88, 89)
    painted[world_y < .038] = (68, 73, 74)

    for i, (_, _, outward, room) in enumerate(walls):
        own = wall_id[None, :] == i
        if room is None:
            # Recessed narrow sidelights at the ends of the corridor.
            exposed = own & (abs(U - 2) < .44) & (world_y > 1.13) & (world_y < 2.37)
            eligible = i % 4 == 1 and outward[1] != 0
            if eligible:
                frame = own & (abs(U - 2) < .48) & (world_y > 1.09) & (world_y < 2.41)
                painted[frame] = (121, 131, 132)
                sky = material((193, 211, 218), .93 + np.clip(world_y - 1.12, 0, 1.4) * .06)
                painted[exposed] = sky[exposed]
                painted[exposed & (abs(world_y - 1.77) < .015)] = (133, 148, 149)
            continue

        center = 2 + room.get("offset", 0)
        rel = U - center
        library = room["id"] == "library"
        office = room["id"] == "office"
        panel_width = .78 if library else .58
        frame = own & (abs(rel) < panel_width + .057) & (world_y < 2.25)
        painted[frame] = (49, 64, 74)
        body = own & (abs(rel) < panel_width) & (world_y < 2.19)
        colors = {
            "office": (138, 103, 74),
            "library": (50, 97, 90),
            "n205": (43, 69, 101),
        }
        texture = grain(U, world_y, 42) * .035
        if office:
            texture += np.cos(rel * 122 + np.sin(world_y * 1.7)) * .022
        door = material(colors.get(room["id"], (51, 68, 83)),
                        .90 + .10 * world_y + .06 * np.cos(rel * 3) + texture)
        painted[body] = door[body]
        glass_offset = abs(rel) - .38 if library else rel + .15
        glass_width = .31 if office else .18 if library else .118
        glass_frame = body & (abs(glass_offset) < glass_width + .035) & (world_y > .88) & (world_y < 1.93)
        painted[glass_frame] = (28, 42, 51)
        glass = body & (abs(glass_offset) < glass_width) & (world_y > .92) & (world_y < 1.89)
        reflect = .86 + .26 * np.sin((world_y + rel) * 1.85)
        window_color = material((109, 139, 148), reflect)
        painted[glass] = window_color[glass]
        painted[glass & (abs(world_y - 1.42) < .011)] = (145, 166, 170)
        painted[glass & (abs(glass_offset) < .009)] = (124, 146, 152)
        painted[body & library & (abs(rel) < .012)] = (45, 70, 67)
        plate = body & (abs(rel - .42) < .03) & (abs(world_y - 1.04) < .09)
        painted[plate] = (172, 178, 174)
        handle = body & (rel > .31) & (rel < .43) & (abs(world_y - 1.04) < .017)
        painted[handle] = (213, 214, 200)
        plaque_x = center - .82 if center > .95 else center + .82
        plaque = own & (abs(U - plaque_x) < .115) & (abs(world_y - 1.45) < .095)
        painted[plaque] = (127, 135, 135)
    return painted


def render(layout, walls, tile, heading):
    width, height = layout["width"], layout["height"]
    focus, horizon, eye_y = layout["focal"], layout["horizon"], layout["eyeHeight"]
    size = layout["size"]
    eye = np.array(tile["grid"]) * size + np.array(tile.get("eye", [0, 0]))
    forward = np.array(layout["directions"][heading])
    right = np.array([-forward[1], forward[0]])
    screen_x = (np.arange(width) + .5 - width / 2) / focus
    screen_y = (horizon - np.arange(height) - .5)[:, None] / focus
    rays = forward + screen_x[:, None] * right
    wall_depth, wall_id, wall_u = depth_to_walls(eye, rays, walls, size)
    at_wall_y = eye_y + wall_depth[None, :] * screen_y
    floor_mask = at_wall_y < 0
    ceiling_mask = at_wall_y > WALL_HEIGHT
    surface_depth = np.broadcast_to(wall_depth[None, :], at_wall_y.shape).copy()
    np.divide(-eye_y, screen_y, where=floor_mask, out=surface_depth)
    np.divide(WALL_HEIGHT - eye_y, screen_y, where=ceiling_mask, out=surface_depth)
    x = eye[0] + rays[None, :, 0] * surface_depth
    z = eye[1] + rays[None, :, 1] * surface_depth
    floor, ceiling = surfaces(x, z, surface_depth, layout)
    color = paint_walls(at_wall_y, wall_u, wall_id, surface_depth, walls)
    color[floor_mask] = floor[floor_mask]
    color[ceiling_mask] = ceiling[ceiling_mask]
    vignette = 1 - .075 * (screen_x[None, :] ** 2 + (screen_y * .43) ** 2)
    image = Image.fromarray(np.uint8(np.clip(color * vignette[..., None], 0, 255)))
    jpg = BytesIO()
    image.save(jpg, format="JPEG", quality=83, optimize=True)

    doors = {}
    for i, (origin, tangent, normal, room) in enumerate(walls):
        if not room:
            continue
        anchor = origin + tangent * (size / 2 + room.get("offset", 0)) - normal * .006
        delta = anchor - eye
        depth = delta @ forward
        if depth < .35:
            continue
        sx = width / 2 + focus * (delta @ right) / depth
        sy = horizon + focus * (eye_y - 1.54) / depth
        if 12 <= sx <= width - 12 and 0 <= sy < height and wall_id[int(sx)] == i:
            doors[room["id"]] = [round(sx, 2), round(sy, 2), round(depth, 2)]
    return b64encode(jpg.getvalue()).decode(), doors


def main():
    html = DEMO.read_text(encoding="utf-8")
    layout = read_block(html, "corridor-layout")
    rooms = read_block(html, "campus-directory")
    walls = walls_for(layout, rooms)
    images = []
    anchors = {}
    for name, tile in layout["tiles"].items():
        for heading, _ in enumerate(layout["directions"]):
            data, doors = render(layout, walls, tile, heading)
            key = f"{name}:{heading}"
            anchors[key] = doors
            active = " data-active" if name == layout["start"] and heading == layout["heading"] else ""
            images.append(f'          <img class="camera" data-view="{key}"{active} src="data:image/jpeg;base64,{data}" decoding="async" alt="">\n')
    start = html.index('          <img class="camera')
    end = html.index('          <div class="camera-shade">', start)
    html = html[:start] + "".join(images) + html[end:]
    html = re.sub(r'(<script id="tile-doors" type="application/json">).*?(</script>)',
                  lambda m: m[1] + json.dumps(anchors, separators=(",", ":")) + m[2], html, flags=re.S)
    DEMO.write_text(html, encoding="utf-8")
    print(f"Baked {len(images)} views. Door visibility: {sum(bool(doors) for doors in anchors.values())} views.")


if __name__ == "__main__":
    main()
