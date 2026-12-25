import assert from "node:assert/strict";
import test from "node:test";
import railway from "../../.railway/railway.ts";

const config = (environment) => railway({ projectName: "PDC Check-in", environment });

for (const environment of ["staging", "production"]) {
  test(`${environment}: one app and one PostgreSQL 17 database`, () => {
    const { resources } = config(environment);
    assert.deepEqual(resources.map((item) => item.name).sort(), ["Postgres", "pdcdemscheckin"]);
    const database = resources.find((item) => item.type === "database");
    assert.equal(database.engine, "postgres");
    assert.equal(database.source.image, "ghcr.io/railwayapp-templates/postgres-ssl:17");
    assert.deepEqual(database.deploy.multiRegionConfig, { iad: { numReplicas: 1 } });
  });

  test(`${environment}: one replica, migrations before deploy, readiness check, no trigger`, () => {
    const app = config(environment).resources.find((item) => item.name === "pdcdemscheckin");
    assert.deepEqual(app.deploy.multiRegionConfig, { iad: { numReplicas: 1 } });
    assert.deepEqual(app.deploy.preDeployCommand, ["alembic upgrade head"]);
    assert.equal(app.deploy.healthcheckPath, "/api/ready");
    assert.equal(app.deploy.healthcheckTimeout, 120);
    assert.equal(app.build.builder, "DOCKERFILE");
    assert.equal(app.build.dockerfilePath, "Dockerfile");
    assert.deepEqual(app.source, { type: "github" });
  });

  test(`${environment}: no variables or secrets in the definition`, () => {
    const result = config(environment);
    assert.deepEqual(result.variables, { managed: false });
    assert.ok(result.resources.every((item) => item.variables === undefined));
  });
}

test("wrong project or environment fails closed", () => {
  assert.throws(() => railway({ projectName: "Other project", environment: "production" }));
  assert.throws(() => config("preview"));
});
