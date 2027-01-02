---
title: Calculate wall area from a floor plan
description: Get the wall area of a room from its perimeter and ceiling height, subtract doors and windows, and estimate paint or tiles. With an example.
nav: Wall area
summary: For paint, tiles or plasterboard
translation: metros-cuadrados-pared
clip: measure
order: 3
updated: 2027-01-02
---

# How to calculate wall area from a floor plan

Multiply the perimeter of the room by the ceiling height, then subtract the doors and windows.

## An example

Bedroom 1 of the sample house measures 3.90 × 3.20 m and has one door and one window. With a ceiling at 2.50 m:

|                | Calculation    |    m² |
| -------------- | -------------- | ----: |
| All the walls  | 14.20 × 2.50 m | 35.50 |
| Door           | 0.80 × 2.10 m  | −1.68 |
| Window         | 1.50 × 1.20 m  | −1.80 |
| Walls to cover |                | 32.02 |

Two coats of a paint that covers 10 m² per litre take 32.02 × 2 ÷ 10 = 6.4 litres. The real coverage is on the tin.

## Get the perimeter from the plan

When you measure a room in Planispan, its label shows the perimeter next to the area.

{{clip measure P is the perimeter and A is the area.}}

If you have many rooms with the same ceiling height, the app can multiply for you:

1. [Measure the rooms](floor-plan-area) with Rectangle or Polygon.
2. In Classifications, create a dimension such as Finishes with a value called Painted walls, and assign the rooms to it.
3. Open the value. Under Derived quantity, choose Area from perimeter and enter the height.
4. Add waste and a unit price if you also want the cost.

The result includes doors and windows, so calculate the openings separately and subtract them. If you draw the walls as lines, choose Area from length instead.

## If you have elevations

Trace the wall on the elevation with Polygon and use Subtract area on each opening. It takes longer but gives the exact shape, which matters for gables and sloping ceilings.

## Should you subtract small openings?

It depends on the trade and on what you agreed. Painters often leave small windows in, because painting around them takes as long as painting the wall. For tiles, openings are usually taken out and waste is added. Settle the rule before you compare quotes.
