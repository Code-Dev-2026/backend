import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  StreamableFile,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { map } from "rxjs/operators";

export interface ResponseFormat<T> {
  success: boolean;
  statusCode: number;
  timestamp: string;
  data: T;
}

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<
  T,
  ResponseFormat<T> | StreamableFile
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ResponseFormat<T> | StreamableFile> {
    const statusCode = context.switchToHttp().getResponse().statusCode;

    return next.handle().pipe(
      // Los archivos binarios (p. ej. reportes PDF) se entregan sin envoltorio JSON.
      map((data) =>
        data instanceof StreamableFile
          ? data
          : {
              success: true,
              statusCode,
              timestamp: new Date().toISOString(),
              data,
            },
      ),
    );
  }
}
