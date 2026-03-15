export type ModelType = 'gemini' | 'gemini-pro' | 'openai' | 'anthropic';

export interface Message {
  id?: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: any;
}

export interface Chat {
  id: string;
  userId: string;
  title: string;
  model: ModelType;
  createdAt: any;
  updatedAt: any;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}
