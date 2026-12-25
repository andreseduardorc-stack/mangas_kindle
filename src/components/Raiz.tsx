import React, { useState } from 'react';
import App from '../App';
import { EntrarView } from './EntrarView';

// ---------------------------------------------------------------------------
// IMPORTANTE 6 — con el almacenamiento bloqueado (ventana privada, datos de
// sitio desactivados), `EntrarView` era un muro: `listProfiles()` da `[]`,
// `createProfile` lanza y `login()` da `null`, sin ninguna salida — el
// usuario se quedaba fuera de TODA la app, no solo sin poder guardar nada.
//
// `sesionAbierta` se decide en `main.tsx`, antes del primer render de este
// componente: una sola vez, nunca con un `useState` aquí dentro, que es
// justo lo que `main.tsx` explica que hay que evitar (`App` sembraría la
// biblioteca de ejemplo por encima de lo que hubiera guardado). «Continuar
// sin guardar perfil» es distinto: es una decisión que toma la persona, en
// respuesta a un clic, y por eso SÍ vive en un `useState` — pero en este
// componente de nivel superior, nunca dentro de `App`.
//
// Vive en su propio archivo, y no inline en `main.tsx`, porque el lint del
// proyecto (fast refresh) se queja de un componente sin exportar en un
// archivo que no son solo componentes — `main.tsx` también arranca el
// Service Worker.
// ---------------------------------------------------------------------------

export const Raiz: React.FC<{ sesionAbierta: boolean }> = ({ sesionAbierta }) => {
  const [continuarSinPerfil, setContinuarSinPerfil] = useState(false);

  return sesionAbierta || continuarSinPerfil ? (
    <App />
  ) : (
    <EntrarView onContinuarSinGuardarPerfil={() => setContinuarSinPerfil(true)} />
  );
};
