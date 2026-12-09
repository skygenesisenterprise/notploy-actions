/** The only output surface the lifecycle has. */
export interface Logger {
  info(message: string): void;
  warning(message: string): void;
  error(message: string): void;
  mask?(secret: string): void;
}

export const silentLogger: Logger = {
  info() {},
  warning() {},
  error() {},
};
