import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

// El valor (fecha ISO 8601) no puede ser anterior al de otra propiedad del mismo objeto.
// Si alguna de las dos falta o no es una fecha válida no opina: de eso se encargan sus propios validadores.
export function IsNotBefore(
  property: string,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isNotBefore',
      target: object.constructor,
      propertyName,
      constraints: [property],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const [otherProperty] = args.constraints as [string];
          const other = (args.object as Record<string, unknown>)[otherProperty];
          if (typeof value !== 'string' || typeof other !== 'string') {
            return true;
          }
          const end = Date.parse(value);
          const start = Date.parse(other);
          if (Number.isNaN(end) || Number.isNaN(start)) {
            return true;
          }
          return end >= start;
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} no puede ser anterior a ${String(args.constraints[0])}`;
        },
      },
    });
  };
}
