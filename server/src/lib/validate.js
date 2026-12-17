import { AppError } from './errors.js';

export function validate(schema, location = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[location]);
    if (!result.success) {
      return next(
        new AppError(
          400,
          'VALIDATION_FAILED',
          'The request contains invalid values.',
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        ),
      );
    }
    if (location === 'query') req.validatedQuery = result.data;
    else req[location] = result.data;
    next();
  };
}
