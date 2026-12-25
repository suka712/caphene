// Postgres integer range, so an odd or oversized id is refused before a query
// can fail on it.
export const parseId = (value: unknown) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
};
