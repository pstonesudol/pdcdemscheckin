import { defineRailway, postgres, project, service } from "railway/iac";

export default defineRailway((ctx) => {
  if (ctx.projectName !== "PDC Check-in" || !["staging", "production"].includes(ctx.environment)) {
    throw new Error("Select the PDC Check-in project and its staging or production environment.");
  }
  // The library default is PostgreSQL 18, so 17 must be set here.
  const database = postgres("Postgres", { region: "iad", image: "ghcr.io/railwayapp-templates/postgres-ssl:17" });
  const app = service("pdcdemscheckin", {
    // No repo or branch: the deploy workflow uploads the approved commit.
    source: { type: "github" },
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    preDeploy: "alembic upgrade head",
    healthcheck: "/api/ready",
    healthcheckTimeout: 120,
    // Request limits are kept in memory, so exactly one replica.
    replicas: { iad: 1 },
  });
  return project("PDC Check-in", { variables: { managed: false }, resources: [database, app] });
});
