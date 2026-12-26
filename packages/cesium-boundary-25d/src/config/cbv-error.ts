/**
 * 库统一错误：英文 message + CBV-xxx 错误码。
 */
export class CbvError extends Error {
  /** CBV 错误码，如 'CBV-406' */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CbvError';
    this.code = code;
  }
}
