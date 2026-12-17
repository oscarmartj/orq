---
name: orquestador
description: Reparte trabajo de programación entre Claude y Codex según dificultad y cuota disponible. Úsala en tareas grandes, divisibles o largas, o cuando el usuario pida orquestar, delegar o ahorrar cuota. No la uses en cambios de dos o tres ficheros.
---

# Orquestador

Tú planificas, repartes y revisas. `orq` sabe cuánta cuota queda y recomienda a quién dar cada parte.

1. Ejecuta `orq status`. Si falla, dilo y trabaja sin delegar.
2. Si la tarea es pequeña, hazla tú. Coordinar cuesta más de lo que ahorra.
3. Divide el trabajo en partes independientes. Dos agentes nunca editan los mismos ficheros.
4. Clasifica cada parte:
   - Dificultad `baja`: buscar, renombrar, documentar.
   - Dificultad `media`: función acotada con tests.
   - Dificultad `alta`: arquitectura, fallo difícil, seguridad.
   - Tamaño `s`, `m` o `l`.
5. Pide recomendación: `orq route "resumen de la parte" --dificultad media --tam m`. Anota el número de decisión.
6. Escribe el encargo: objetivo, ficheros permitidos, criterio de aceptación y comando de tests.
7. Lánzalo como indica la línea «Cómo»:
   - Claude: subagente indicando siempre el modelo. Sin indicarlo hereda el de la sesión y no ahorra.
   - Codex: guarda el encargo en `encargo.md` y ejecuta el comando. Trabaja en su propio worktree.
8. Revisa el diff y ejecuta los tests tú mismo. No des por bueno el resumen del agente.
9. Cierra cada parte: `orq done ID --resultado hecha`, `"a medias"` o `fallida`.
10. Si falla, repite una sola vez con la alternativa o más dificultad. Después, para y pregunta.

Para una revisión importante, pide una segunda opinión a la otra familia: si escribió Claude, usa `orq route "revisar X" --dificultad alta --excluir claude`.

## Límites

- Pide permiso antes de fusionar en la rama principal, desplegar o gastar un reset de Codex.
- No uses `--dangerously-skip-permissions` ni `danger-full-access`.
- Codex comparte cuota con ChatGPT. Si está en «vigila», avisa antes de lanzar una tarea `l`.

Termina con un resumen: qué hizo cada modelo, qué tests pasan y qué queda pendiente.
