import { createAdkPlanner, DEFAULT_MODEL } from "./planner.js";
import { createCloudRunServer } from "./server.js";

const model = process.env.GLASS_CLOUD_MODEL ?? DEFAULT_MODEL;
const port = Number(process.env.PORT ?? 8080);
const server = createCloudRunServer({ planner: createAdkPlanner({ model }), model });

server.listen(port, "0.0.0.0", () => {
  process.stderr.write(`Glass Cloud Run planner listening on ${port} with ${model}\n`);
});
