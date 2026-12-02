import { ExecutionContext, CallHandler, StreamableFile } from "@nestjs/common";
import { of } from "rxjs";
import { ResponseFormat, TransformInterceptor } from "./transform.interceptor";

describe("TransformInterceptor", () => {
  let interceptor: TransformInterceptor<unknown>;

  const mockContext = {
    switchToHttp: () => ({
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as unknown as ExecutionContext;

  beforeEach(() => {
    interceptor = new TransformInterceptor();
  });

  it("debe envolver la respuesta en el formato estándar { success, statusCode, data }", (done) => {
    const mockHandler: CallHandler = {
      handle: () => of({ test: "valor" }),
    };

    interceptor.intercept(mockContext, mockHandler).subscribe({
      next: (value) => {
        const result = value as ResponseFormat<unknown>;
        expect(result.success).toBe(true);
        expect(result.statusCode).toBe(200);
        expect(result.data).toEqual({ test: "valor" });
        expect(result.timestamp).toBeDefined();
        done();
      },
    });
  });

  it("entrega archivos binarios (StreamableFile) sin envolverlos en JSON", (done) => {
    const file = new StreamableFile(Buffer.from("%PDF-1.4"));
    const mockHandler: CallHandler = { handle: () => of(file) };

    interceptor.intercept(mockContext, mockHandler).subscribe({
      next: (result) => {
        expect(result).toBe(file);
        done();
      },
    });
  });
});
