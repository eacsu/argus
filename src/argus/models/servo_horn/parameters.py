"""Nominal drawing dimensions and the repository's reference output spline."""

from dataclasses import replace

from argus.models.servo_horn import HornArm, HornEnvelope, ServoHornParameters
from argus.models.sg90s.parameters import SG90S


HORN_ENVELOPE = HornEnvelope(
    main_arm=HornArm(span=26.25, tip_width=4.7, hole_offsets=tuple(5.8 + n * 2.5 for n in range(3))),
    hub_diameter=6.75,
    arm_thickness=1.95,
    overall_height=3.96,
)

SERVO_HORN_PARAMETERS = ServoHornParameters(
    envelope=HORN_ENVELOPE,
    socket=replace(SG90S.spline, phase=13.3917, depth=2.8, clearance=0.05),
    arm_hole_diameter=1.2,
    center_hole_diameter=2.1,
)


LONG_ARM_HOLE_DIAMETER = 1.45
LONG_CENTER_HOLE_DIAMETER = 2.36
LONG_SPAN = 33.5
OUTER_PAIR_PITCH = 2.43
LONG_TIP_TO_OUTER_HOLE = 1.15
SHORT_OUTERMOST_HOLE = 6.55
TIP_TO_NEAREST_CENTER_HOLE_EDGE = (13.58, 16.0)  # +Y six-hole tip, -Y seven-hole tip
_EDGE_SCALE = (LONG_SPAN - LONG_CENTER_HOLE_DIAMETER) / sum(TIP_TO_NEAREST_CENTER_HOLE_EDGE)
_MAIN_REACHES = tuple(
    edge * _EDGE_SCALE + LONG_CENTER_HOLE_DIAMETER / 2 for edge in TIP_TO_NEAREST_CENTER_HOLE_EDGE
)


def _long_arm_row(count: int, outside_span: float, reach: float) -> tuple[float, ...]:
    """Convert the sample's edge-to-edge row span to hole centers."""
    last = reach - LONG_TIP_TO_OUTER_HOLE
    first = last - (outside_span - LONG_ARM_HOLE_DIAMETER)
    pitch = (last - OUTER_PAIR_PITCH - first) / (count - 2)
    return tuple(first + index * pitch for index in range(count - 1)) + (last,)

LONG_HORN_PARAMETERS = ServoHornParameters(
    envelope=HornEnvelope(
        main_arm=HornArm(
            span=LONG_SPAN, tip_width=4.1, root_width=6.4,
            hole_offsets=_long_arm_row(6, 11, _MAIN_REACHES[0]),
        ),
        short_arm=HornArm(
            span=16.3, tip_width=3.6,
            hole_offsets=(SHORT_OUTERMOST_HOLE - OUTER_PAIR_PITCH, SHORT_OUTERMOST_HOLE),
        ),
        hub_diameter=6.74,
        arm_thickness=2.25,
        overall_height=4.62,
        opposite_main_holes=_long_arm_row(7, 13, _MAIN_REACHES[1]),
        main_midpoint=(_MAIN_REACHES[0] - _MAIN_REACHES[1]) / 2,
        opposite_main_root_width=6.8,
    ),
    socket=replace(SERVO_HORN_PARAMETERS.socket, depth=3.4, clearance=0.1),
    arm_hole_diameter=LONG_ARM_HOLE_DIAMETER,
    center_hole_diameter=LONG_CENTER_HOLE_DIAMETER,
)


def with_short_arm_adjustment(envelope: HornEnvelope, shift: float) -> HornEnvelope:
    """Move the transverse arms and hub towards +Y when viewed against the fixed main tips."""
    if not shift:
        return envelope
    positive, negative = envelope.arms()[1::2]
    return replace(
        envelope,
        main_midpoint=envelope.main_midpoint - shift,
        main_arm=replace(positive, hole_offsets=tuple(offset - shift for offset in positive.hole_offsets)),
        opposite_main_holes=tuple(offset + shift for offset in negative.hole_offsets),
    )
