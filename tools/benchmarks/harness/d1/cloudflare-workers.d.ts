// The part of `cloudflare:workers` serve.ts calls. All of @cloudflare/workers-types would replace Node's own globals, which the harness's other files use.
declare module "cloudflare:workers" {
  /** Runs `work` with `env` as the env every module in the Worker imports. */
  export function withEnv<T>(env: object, work: () => T): T;
}
