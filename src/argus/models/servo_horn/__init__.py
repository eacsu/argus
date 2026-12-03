"""Parametric four-arm servo horn and its socket for the output shaft."""

from dataclasses import dataclass, replace
from math import cos, hypot, radians, sin, sqrt

from build123d import Face, Solid

from argus.models.common import Z, Outline, Prism, cylinder


@dataclass(frozen=True)
class HornArm:
    span: float
    tip_width: float
    hole_offsets: tuple[float, ...]
    root_width: float | None = None


@dataclass(frozen=True)
class HornEnvelope:
    main_arm: HornArm
    hub_diameter: float
    arm_thickness: float
    overall_height: float
    short_arm: HornArm | None = None
    opposite_main_holes: tuple[float, ...] | None = None
    main_midpoint: float = 0.0
    opposite_main_root_width: float | None = None

    def arms(self) -> tuple[HornArm, ...]:
        along_x = self.short_arm or self.main_arm
        opposite = self.main_arm
        if self.opposite_main_holes is not None:
            opposite = replace(opposite, hole_offsets=self.opposite_main_holes)
        if self.opposite_main_root_width is not None:
            opposite = replace(opposite, root_width=self.opposite_main_root_width)
        return along_x, self.main_arm, along_x, opposite

    def main_reaches(self) -> tuple[float, float]:
        """Measure the +Y and -Y main tips from the hub axis."""
        half = self.main_arm.span / 2
        return half + self.main_midpoint, half - self.main_midpoint


ARM_DIRECTIONS = ((1, 0), (0, 1), (-1, 0), (0, -1))


@dataclass(frozen=True)
class SplineSocket:
    teeth: int
    major_diameter: float
    minor_diameter: float
    tip_angle: float
    phase: float
    depth: float
    clearance: float

    def outline(self, z: float) -> Outline:
        """Repeat the measured profile of one output tooth around the axis."""
        pitch = 360 / self.teeth
        major_radius, minor_radius = self.major_diameter / 2, self.minor_diameter / 2
        half_tip = self.tip_angle / 2

        def point(radius: float, angle: float) -> tuple[float, float, float]:
            theta = radians(angle)
            return radius * cos(theta), radius * sin(theta), z

        vertices, arcs = [], []
        for index in range(self.teeth):
            angle = self.phase + index * pitch
            arcs.append((len(vertices) + 1, point(major_radius, angle)))
            vertices.extend((
                point(minor_radius, angle - pitch / 2),
                point(major_radius, angle - half_tip),
                point(major_radius, angle + half_tip),
            ))
        return Outline(tuple(vertices), tuple(arcs))

    def cutter(self, top: float) -> Solid:
        wire = self.outline(top - self.depth).wire()
        if self.clearance:
            wire = wire.offset_2d(self.clearance)
        return Solid.extrude(Face(wire), (0, 0, self.depth + 1))


@dataclass(frozen=True)
class ServoHornParameters:
    envelope: HornEnvelope
    socket: SplineSocket
    arm_hole_diameter: float
    center_hole_diameter: float


def horn_outline(
    horn: HornEnvelope, center: tuple[float, float], z: float, *, clearance: float = 0,
) -> Outline:
    """Draw the arm profile, with a lateral offset when used as a seat cutter."""
    if horn.short_arm is not None and horn.main_arm.root_width is not None:
        cx, cy = center
        vertices, arcs = [], []
        for sign, reach, arm in zip((1, -1), horn.main_reaches(), horn.arms()[1::2]):
            half, half_arcs = _long_horn_half(reach, arm, horn.short_arm, horn.hub_diameter / 2, clearance)
            start = len(vertices)
            vertices.extend((cx + sign * x, cy + sign * y, z) for x, y in half)
            arcs.extend((start + index, (cx + sign * x, cy + sign * y, z)) for index, (x, y) in half_arcs)
        return Outline(tuple(vertices), tuple(arcs))

    root = horn.hub_diameter / 2 + clearance
    blend = 1.0
    shoulder = root + blend
    arc_mid = shoulder - blend / sqrt(2)
    vertices, arcs = [], []
    for arm, (dx, dy) in zip(horn.arms(), ARM_DIRECTIONS):
        tip_x = (arm.span - arm.tip_width) / 2
        tip_radius = arm.tip_width / 2 + clearance
        points = (
            (tip_x, -tip_radius), (tip_x, tip_radius), (shoulder, root), (root, shoulder),
            (tip_x + tip_radius, 0.0), (arc_mid, arc_mid),
        )
        *corners, tip_arc, root_arc = [
            (center[0] + dx * x - dy * y, center[1] + dy * x + dx * y, z) for x, y in points
        ]
        start = len(vertices)
        vertices.extend(corners)
        arcs.extend(((start, tip_arc), (start + 2, root_arc)))
    return Outline(tuple(vertices), tuple(arcs))


def _tapered_flank(arm: HornArm, reach: float, root_station: float, clearance: float):
    """Return the flank normal, offset and tangent point in across/along coordinates."""
    root = (arm.root_width or arm.tip_width) / 2
    radius = arm.tip_width / 2
    cap = reach - radius
    run = cap - root_station
    distance_squared = root**2 + run**2
    tangent_length = sqrt(distance_squared - radius**2)
    across = (radius * root + tangent_length * run) / distance_squared
    along = (tangent_length * root - radius * run) / distance_squared
    limit = across * root + along * root_station + clearance
    tangent = (across * (radius + clearance), cap + along * (radius + clearance))
    return across, along, limit, tangent


def _long_horn_half(reach: float, main: HornArm, short: HornArm, root_station: float, clearance: float):
    nx, ny, long_limit, (tip_x, tip_y) = _tapered_flank(main, reach, root_station, clearance)
    sy, sx, short_limit, (short_y, short_x) = _tapered_flank(short, short.span / 2, root_station, clearance)

    # Tangent fillet between the two tapered flanks.
    blend = max(0.01, 0.7 - clearance)
    long_offset, short_offset = long_limit + blend, short_limit + blend
    determinant = nx * sy - ny * sx
    blend_x = (long_offset * sy - ny * short_offset) / determinant
    blend_y = (nx * short_offset - sx * long_offset) / determinant
    long_tangent = (blend_x - nx * blend, blend_y - ny * blend)
    short_tangent = (blend_x - sx * blend, blend_y - sy * blend)
    normal_x, normal_y = nx + sx, ny + sy
    midpoint_scale = blend / hypot(normal_x, normal_y)
    arc_x = blend_x - normal_x * midpoint_scale
    arc_y = blend_y - normal_y * midpoint_scale

    half = (
        (short_x, -short_y), (short_x, short_y), short_tangent, long_tangent,
        (tip_x, tip_y), (-tip_x, tip_y), (-long_tangent[0], long_tangent[1]), (-short_tangent[0], short_tangent[1]),
    )
    half_arcs = ((0, (short.span / 2 + clearance, 0)), (2, (arc_x, arc_y)),
                 (4, (0, reach + clearance)), (6, (-arc_x, arc_y)))
    return half, half_arcs


def build_servo_horn(parameters: ServoHornParameters) -> Solid:
    horn = parameters.envelope
    arm_plate = Prism(horn_outline(horn, (0.0, 0.0), 0.0), (0, 0, horn.arm_thickness)).build()
    for arm, (dx, dy) in zip(horn.arms(), ARM_DIRECTIONS):
        for offset in arm.hole_offsets:
            arm_plate -= cylinder(
                parameters.arm_hole_diameter / 2, (dx * offset, dy * offset, -1), Z, horn.arm_thickness + 2,
            )
    hub = cylinder(
        horn.hub_diameter / 2, (0, 0, horn.arm_thickness), Z, horn.overall_height - horn.arm_thickness,
    )
    part = arm_plate + hub
    part -= parameters.socket.cutter(horn.overall_height)
    part -= cylinder(parameters.center_hole_diameter / 2, (0, 0, -1), Z, horn.overall_height + 2)
    return part
