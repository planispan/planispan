---
title: Cómo saber la escala de un plano en PDF
description: Cómo encontrar la escala de un plano, comprobar que es correcta y usarla para medir, aunque el PDF se haya impreso a otro tamaño.
nav: Saber y poner la escala
summary: Y comprobar que es correcta antes de medir
translation: pdf-scale
clip: scale
order: 4
updated: 2027-01-02
---

# Cómo saber la escala de un plano en PDF

Busca la escala en el cajetín y compruébala con una cota del plano. Si no coinciden, fíate de la cota.

{{clip scale Añadir la escala 1:50 a un plano.}}

## Dónde encontrarla

1. En el cajetín, casi siempre abajo a la derecha, o junto al título de cada dibujo. Una página puede tener dibujos a escalas distintas.
2. En la escala gráfica. Crece y se encoge con el dibujo, así que vale para cualquier tamaño de papel.
3. En una cota, como el largo del edificio. Divide la longitud real entre la del papel: si 13 m miden 260 mm en la hoja, la escala es 13.000 ÷ 260 = 1:50.

La [calculadora de escalas](calculadora-escalas) puede hacer esa división.

## Por qué la escala impresa puede estar mal

Solo es cierta en el tamaño de papel original. Si un A3 se guarda como A4, todo se reduce al 71 % y un plano 1:50 pasa a ser 1:71. El cajetín sigue diciendo 1:50.

## Ponla en Planispan

Abre _Scales_ y elige _Add scale_.

| Si tienes                                   | Elige                                                        |
| ------------------------------------------- | ------------------------------------------------------------ |
| Una distancia conocida o una escala gráfica | _Uniform_. Marca los dos extremos y escribe la longitud real |
| Una escala de la que te fías                | 1:20, 1:50 o 1:100, o _Custom ratio_ para cualquier otra     |
| Un escaneado estirado en una dirección      | _X/Y_. Marca una distancia horizontal y otra vertical        |

Marca la distancia más larga que puedas. Desviarse 1 mm es un error del 5 % en 20 mm, pero solo del 0,5 % en 200 mm.

## Compruébala

Elige _Check scale_ y marca otra cota conocida, lejos de la primera y en la otra dirección. Planispan muestra la diferencia en longitud y en porcentaje. Si pasa del 1 %, vuelve a poner la escala.

## Páginas con varias escalas

Una página puede tener más de una escala, por ejemplo una planta 1:50 y un detalle 1:10. Elige la activa debajo del plano antes de medir. Para usar una escala en otra página, cópiala en _Scales_, ve a esa página y elige _Apply copied scale_.
