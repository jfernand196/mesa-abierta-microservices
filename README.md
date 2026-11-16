# Jornada de Almuerzo Gratis 🍽️

Sistema de microservicios orientado a eventos (AWS Lambda, SNS + SQS, PostgreSQL en Neon) para el reto de Alegra. El diseño completo y las decisiones están en [`docs/PLANNING.md`](docs/PLANNING.md); este README se completa el día 7.

## Riesgos conocidos

- **Abuso de `POST /orders`.** La API es pública por requisito del reto y `POST /orders` acepta hasta 500 platos por petición. Hoy la protegen la validación de `quantity`, el _throttling_ del stage de API Gateway (20 req/s, ráfaga 50) y la concurrencia máxima de 5 de `market-service`, que cuida a la plaza aunque lleguen miles de platos; aun así, un cliente podría crear muchos platos en poco tiempo. **En producción:** AWS WAF delante de la API con una regla _rate-based_ por IP (p. ej. 10 pedidos cada 5 minutos) y autenticación (p. ej. Cognito). Detalle en [`docs/PLANNING.md` §8.1 y §13](docs/PLANNING.md).
