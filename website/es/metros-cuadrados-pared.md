---
title: Calcular los metros cuadrados de una pared
description: Calcula los metros cuadrados de pared de una habitación, descuenta puertas y ventanas, y estima la pintura o los azulejos. Con un ejemplo.
nav: Metros cuadrados de pared
summary: Para pintura, azulejos o tabiques
translation: wall-area
clip: measure
order: 3
updated: 2027-01-02
---

# Cómo calcular los metros cuadrados de una pared

Multiplica el largo por el alto y resta las puertas y las ventanas. Para una habitación entera, usa el perímetro como largo.

## Un ejemplo

El dormitorio 1 de la casa de ejemplo mide 3,90 × 3,20 m y tiene una puerta y una ventana. Con el techo a 2,50 m:

|                   | Cálculo        |    m² |
| ----------------- | -------------- | ----: |
| Todas las paredes | 14,20 × 2,50 m | 35,50 |
| Puerta            | 0,80 × 2,10 m  | −1,68 |
| Ventana           | 1,50 × 1,20 m  | −1,80 |
| Pared por cubrir  |                | 32,02 |

Dos manos de una pintura que cubre 10 m² por litro son 32,02 × 2 ÷ 10 = 6,4 litros. El rendimiento real viene en el bote.

## Saca el perímetro del plano

Al medir una habitación en Planispan, su etiqueta muestra el perímetro junto a la superficie.

{{clip measure P es el perímetro y A, la superficie.}}

Si hay muchas habitaciones con la misma altura, la app puede multiplicar por ti:

1. [Mide las habitaciones](metros-cuadrados-plano) con _Rectangle_ o _Polygon_.
2. En _Classifications_, crea una dimensión como «Acabados» con el valor «Paredes pintadas» y asígnale las habitaciones.
3. Abre ese valor. En _Derived quantity_, elige _Area from perimeter_ y escribe la altura.
4. Añade la merma y el precio si también quieres el coste.

El resultado incluye las puertas y las ventanas, así que calcula los huecos aparte y réstalos. Si dibujas las paredes como líneas, elige _Area from length_.

## Si tienes los alzados

Dibuja la pared en el alzado con _Polygon_ y usa _Subtract area_ en cada hueco. Se tarda más, pero obtienes la forma exacta, algo importante en hastiales y techos inclinados.

## ¿Hay que descontar los huecos pequeños?

Depende del oficio y de lo que se haya acordado. En pintura es frecuente no descontar las ventanas pequeñas, porque recortar alrededor lleva tanto tiempo como pintar la pared. En azulejos se suelen descontar los huecos y añadir merma. Acuerda el criterio antes de comparar presupuestos.
