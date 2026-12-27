export interface ClassSummary {
  id: number;
  name: string;
  subject: string;
  description: string;
  isPublic: boolean;
  memberCount: number;
}

export interface MyClass extends ClassSummary {
  role: "owner" | "member";
  lastMessageAt: string | null;
  unreadCount: number;
  nextSessionAt: string | null;
}

export interface ClassMember {
  userId: number;
  role: "owner" | "member";
  displayName: string;
  photoUrl: string | null;
  // Null for members who joined with just a name.
  major: string | null;
  year: string | null;
}

export interface StudySession {
  id: number;
  title: string;
  startsAt: string;
  durationMinutes: number;
  createdBy: number;
}

export interface ClassDetail extends ClassSummary {
  inviteCode: string;
  members: ClassMember[];
  sessions: StudySession[];
}

export interface ClassMessage {
  id: number;
  classId: number;
  senderId: number;
  senderName: string;
  senderPhotoUrl: string | null;
  content: string;
  createdAt: string;
}
