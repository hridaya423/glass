
declare module "modern-screenshot" {
  export function domToCanvas(
    node: Node,
    options?: Record<string, unknown>
  ): Promise<HTMLCanvasElement>;
}
