const APPLE_PLACE_ID = /^[\w.-]{1,200}$/;

export const isApplePlaceId = (id: string | undefined): id is string =>
  id !== undefined && APPLE_PLACE_ID.test(id);
