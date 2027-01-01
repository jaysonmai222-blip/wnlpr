// The one error the data layer throws on purpose. `message` can be shown as it is.
// Codes: 'invalid', 'duplicate' (with .id), 'missing', 'full', 'unavailable', 'signed-out', 'unexpected'.

export class DataError extends Error {
  constructor(code, message, { field = null, id = null, cause } = {}) {
    super(message, { cause });
    this.name = 'DataError';
    this.code = code;
    this.field = field;
    this.id = id;
  }
}
