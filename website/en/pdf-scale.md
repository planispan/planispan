---
title: Find and set the scale of a PDF plan
description: How to find the scale of a PDF drawing, check that it is right and set it for measuring, even if the plan was printed at another size.
nav: Find and set the scale
summary: And check that it is right before you measure
translation: escala-plano-pdf
clip: scale
order: 4
updated: 2027-01-02
---

# How to find and set the scale of a PDF

Look for the ratio in the title block, then check it against a dimension written on the plan. If they disagree, trust the dimension.

{{clip scale Adding a 1:50 scale to a floor plan.}}

## Where to find it

1. In the title block, usually at the bottom right, or beside the title of each drawing. One page can hold drawings at different scales.
2. On the scale bar. It grows and shrinks with the drawing, so it stays right at any paper size.
3. In a written dimension, such as the length of the building. Divide the real length by the length on paper: if 13 m measure 260 mm on the sheet, the scale is 13,000 ÷ 260 = 1:50.

The [scale calculator](scale-calculator) can do that division.

## Why the printed scale can be wrong

The ratio is only true at the original paper size. If an A3 sheet is saved as A4, every length shrinks to 71% and a 1:50 drawing becomes 1:71. The title block still says 1:50.

## Set it in Planispan

Open Scales and choose Add scale.

| If you have                       | Choose                                             |
| --------------------------------- | -------------------------------------------------- |
| A known distance or a scale bar   | Uniform. Mark both ends and type the real length   |
| A ratio you trust                 | 1:20, 1:50 or 1:100, or Custom ratio for any other |
| A scan stretched in one direction | X/Y. Mark one horizontal and one vertical distance |

Mark the longest distance you can. The same slip of 1 mm is a 5% error over 20 mm, but only 0.5% over 200 mm.

## Check it

Choose Check scale and mark another known dimension, far from the first and in the other direction. Planispan shows the difference as a length and as a percentage. If it is above 1%, set the scale again.

## Pages with several scales

A page can have more than one scale, such as a 1:50 plan and a 1:10 detail. Choose the active one below the plan before you measure. To reuse a scale on another page, copy it in Scales, go to that page and choose Apply copied scale.
