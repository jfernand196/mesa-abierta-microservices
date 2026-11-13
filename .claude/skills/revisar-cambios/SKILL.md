---
name: revisar-cambios
description: Revisión de los cambios acumulados al cerrar un día de trabajo (o antes de empezar el siguiente). Corre los checks, revisa el diff contra una lista fija y reporta una tabla hallazgo · prioridad · propuesta. Úsala cuando pida revisar el día, revisar cambios o hacer la revisión de cierre. Solo reporta: no cambia nada sin mi aprobación.
---

# Revisar cambios

**Solo lectura.** No edites, no hagas commit, no muevas tags ni despliegues hasta que yo apruebe cada propuesta.

1. **Base**: el tag `revision/*` más reciente (`git tag --list 'revision/*' --sort=-creatordate | head -1`). Si no hay ninguno, pregúntame desde qué commit revisar. Revisa `git log --oneline <base>..HEAD`, `git diff --stat <base>` y el diff de cada archivo que cambió.
2. **Checks**: `npm run check` y `npm run lockfile:check`. Cualquier fallo entra a la tabla con prioridad alta.
3. **Lista fija**. Los principios y las reglas están en `CLAUDE.md`; léelo y úsalo como fuente, no lo resumas aquí:
   - **Capas**: dominio puro; infra y handlers separados.
   - **SOLID**.
   - **DRY con regla de tres**: señala tanto la abstracción prematura como la tercera repetición.
   - **Nombres**: claros y consistentes con el resto del repo.
   - **Formato de error**: `{ error: { code, message, details? } }` (PLANNING §3.2); un 500 no expone detalles.
   - **Idempotencia**: todo consumidor de SQS registra `processed_messages` en la misma transacción.
   - **IAM mínimo**: acciones y recursos exactos (p. ej. solo `ssm:GetParameter` sobre su contraseña).
   - **Secretos**: nada en el repo, en templates de CDK ni en logs.
   - **PLANNING al día**: tareas marcadas, ADR para cada decisión nueva, contratos (§4.4) iguales al código.
4. **Reporte**: una tabla `Hallazgo · Prioridad (alta/media/baja) · Propuesta`, de mayor a menor prioridad, con `archivo:línea`. Agrega aparte lo que se revisó y está bien, en una línea, y lo que decidiste no cambiar y por qué.
5. **Al final**: propón crear el tag `revision/<YYYY-MM-DD>` en `HEAD` como base de la próxima revisión. Créalo solo si lo apruebo.
