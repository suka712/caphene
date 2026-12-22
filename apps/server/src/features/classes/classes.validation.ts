import { Type } from "typebox";

export const classSchema = Type.Object({
  name: Type.String({ pattern: "\\S", maxLength: 60 }),
  subject: Type.String({ pattern: "\\S", maxLength: 40 }),
  description: Type.Optional(Type.String({ maxLength: 500 })),
  isPublic: Type.Boolean(),
});

export const classMessages = {
  name: "Enter a class name of up to 60 characters",
  subject: "Enter a subject of up to 40 characters",
  description: "Keep the description to 500 characters",
  isPublic: "Choose who can join",
};

export const sessionSchema = Type.Object({
  title: Type.String({ pattern: "\\S", maxLength: 80 }),
  startsAt: Type.String({ format: "date-time" }),
  durationMinutes: Type.Integer({ minimum: 15, maximum: 480 }),
});

export const sessionMessages = {
  title: "Enter a title of up to 80 characters",
  startsAt: "Pick a date and time",
  durationMinutes: "Pick a length between 15 minutes and 8 hours",
};
