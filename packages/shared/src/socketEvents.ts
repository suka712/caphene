// Deploy trigger: verify GitLab CI frontend + backend deploy path.
export const SocketEvents = {
  // Client to Server
  USER_JOINS_MATCH_ROOM: "user_joins_match_room",
  USER_LEAVES_MATCH_ROOM: "user_leaves_match_room",
  USER_SENDS_MESSAGE: "user_sends_message",
  USER_MARKS_READ: "user_marks_read",
  USER_SENDS_CLASS_MESSAGE: "user_sends_class_message",
  USER_MARKS_CLASS_READ: "user_marks_class_read",

  // Server to Client
  MATCH_ROOM_HAS_NEW_MESSAGE: "match_room_has_new_message",
  USER_HAS_NEW_MESSAGE: "user_has_new_message",
  MESSAGES_ARE_READ: "messages_are_read",
  CLASS_HAS_NEW_MESSAGE: "class_has_new_message",
  CLASS_CHANGED: "class_changed",
  CLASS_SESSION_PLANNED: "class_session_planned",
  CALL_STARTED: "call_started",
  ERROR: "error",
} as const;
// Test to redeploy front and backend Jul 8