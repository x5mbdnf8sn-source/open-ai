import React, { useState, useEffect, useRef } from 'react';
import { 
  onAuthStateChanged, 
  User 
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where, 
  orderBy, 
  onSnapshot, 
  addDoc, 
  serverTimestamp, 
  doc, 
  setDoc,
  getDocs,
  deleteDoc,
  updateDoc
} from 'firebase/firestore';
import { auth, db, signInWithGoogle, logout, signInAsGuest } from './firebase';
import { Message, Chat, ModelType } from './types';
import { askGemini } from './services/gemini';
import { cn } from './lib/utils';
import { 
  Send, 
  Plus, 
  MessageSquare, 
  LogOut, 
  User as UserIcon, 
  Bot, 
  Trash2, 
  Menu, 
  X,
  Sparkles,
  Zap,
  BrainCircuit
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [selectedModel, setSelectedModel] = useState<ModelType>('gemini');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const signingInRef = useRef(false);

  useEffect(() => {
    let timer: any;
    if (retryCountdown > 0) {
      timer = setInterval(() => {
        setRetryCountdown(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const handleSignIn = async () => {
    if (signingInRef.current || retryCountdown > 0) return;
    signingInRef.current = true;
    setAuthError(null);
    
    try {
      await signInAsGuest();
    } catch (err: any) {
      console.error("Failed to sign in anonymously:", err);
      const message = err.message || "Authentication failed";
      setAuthError(message);
      
      if (message.includes('auth/too-many-requests')) {
        setRetryCountdown(60); // Increase to 60 second backoff
      }
      setLoading(false);
    } finally {
      signingInRef.current = false;
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      if (u) {
        setUser(u);
        setLoading(false);
        setAuthError(null);
        setRetryCountdown(0);
        // Sync user to Firestore
        try {
          await setDoc(doc(db, 'users', u.uid), {
            uid: u.uid,
            email: u.email || 'guest@omni.ai',
            displayName: u.displayName || 'Guest User',
            photoURL: u.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${u.uid}`,
            isAnonymous: u.isAnonymous,
            updatedAt: serverTimestamp()
          }, { merge: true });
        } catch (err) {
          console.error("Failed to sync user:", err);
        }
      } else {
        handleSignIn();
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user) return;

    const q = query(
      collection(db, 'chats'),
      where('userId', '==', user.uid),
      orderBy('updatedAt', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const chatList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Chat));
      setChats(chatList);
    });

    return unsubscribe;
  }, [user]);

  useEffect(() => {
    if (!activeChatId) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, `chats/${activeChatId}/messages`),
      orderBy('createdAt', 'asc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const msgList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Message));
      setMessages(msgList);
    });

    return unsubscribe;
  }, [activeChatId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const createNewChat = async () => {
    if (!user) return;
    
    const newChat = {
      userId: user.uid,
      title: 'New Chat',
      model: selectedModel,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const docRef = await addDoc(collection(db, 'chats'), newChat);
    setActiveChatId(docRef.id);
    if (window.innerWidth < 768) setIsSidebarOpen(false);
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !user || isSending) return;

    let chatId = activeChatId;
    if (!chatId) {
      const newChat = {
        userId: user.uid,
        title: input.slice(0, 30) + (input.length > 30 ? '...' : ''),
        model: selectedModel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const docRef = await addDoc(collection(db, 'chats'), newChat);
      chatId = docRef.id;
      setActiveChatId(chatId);
    }

    const userMsg: Message = {
      role: 'user',
      content: input,
      createdAt: serverTimestamp(),
      chatId: chatId
    };

    setIsSending(true);
    setInput('');

    try {
      await addDoc(collection(db, `chats/${chatId}/messages`), userMsg);
      await updateDoc(doc(db, 'chats', chatId), { updatedAt: serverTimestamp() });

      let assistantResponse = '';
      
      if (selectedModel === 'gemini' || selectedModel === 'gemini-pro') {
        const history = messages.map(m => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.content }]
        }));
        const modelName = selectedModel === 'gemini-pro' ? 'gemini-3.1-pro-preview' : 'gemini-3-flash-preview';
        assistantResponse = await askGemini(input, history, modelName) || 'No response from Gemini.';
      } else {
        const endpoint = selectedModel === 'openai' ? '/api/chat/openai' : '/api/chat/anthropic';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [...messages, userMsg].map(m => ({
              role: m.role,
              content: m.content
            }))
          })
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        assistantResponse = data.content;
      }

      await addDoc(collection(db, `chats/${chatId}/messages`), {
        role: 'assistant',
        content: assistantResponse,
        createdAt: serverTimestamp(),
        chatId: chatId
      });
      
      // Update title if it's still "New Chat"
      const currentChat = chats.find(c => c.id === chatId);
      if (currentChat?.title === 'New Chat') {
        await updateDoc(doc(db, 'chats', chatId), {
          title: input.slice(0, 30) + (input.length > 30 ? '...' : '')
        });
      }

    } catch (error) {
      console.error("Error sending message:", error);
      alert("Failed to send message. Check console or API keys.");
    } finally {
      setIsSending(false);
    }
  };

  const deleteChat = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Delete this chat?')) return;
    
    await deleteDoc(doc(db, 'chats', id));
    if (activeChatId === id) setActiveChatId(null);
  };

  if (authError) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-zinc-950 text-zinc-100 p-6">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center space-y-6 max-w-md"
        >
          <div className="p-4 bg-red-500/10 rounded-full w-fit mx-auto border border-red-500/20">
            <X className="w-12 h-12 text-red-500" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold">Authentication Error</h2>
            <p className="text-zinc-400 text-sm leading-relaxed">
              {authError.includes('auth/too-many-requests') 
                ? "Too many sign-in attempts. Firebase has temporarily blocked requests from this device to prevent abuse."
                : authError}
            </p>
          </div>
          <button 
            onClick={() => retryCountdown === 0 ? handleSignIn() : null}
            disabled={retryCountdown > 0}
            className="w-full py-3 px-6 bg-zinc-800 hover:bg-zinc-700 disabled:bg-zinc-900 disabled:text-zinc-600 rounded-xl font-medium transition-all flex items-center justify-center gap-2"
          >
            {retryCountdown > 0 ? `Retry in ${retryCountdown}s` : 'Try Again'}
          </button>

          <div className="relative py-4">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-zinc-800"></div>
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-zinc-950 px-2 text-zinc-500">Or bypass with</span>
            </div>
          </div>

          <button 
            onClick={signInWithGoogle}
            className="w-full py-3 px-6 bg-white text-black hover:bg-zinc-200 rounded-xl font-bold transition-all flex items-center justify-center gap-3"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="" />
            Sign in with Google
          </button>
          {authError.includes('auth/operation-not-allowed') && (
            <p className="text-[10px] text-zinc-500 mt-4">
              Tip: Ensure "Anonymous" sign-in is enabled in the Firebase Console.
            </p>
          )}
        </motion.div>
      </div>
    );
  }

  if (loading || !user) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-zinc-950 text-zinc-100 gap-8">
        <div className="animate-pulse flex flex-col items-center gap-4">
          <Sparkles className="w-12 h-12 text-emerald-500 animate-bounce" />
          <p className="text-zinc-400 font-medium">Initializing OmniAI...</p>
        </div>
        
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1 }}
          className="flex flex-col items-center gap-4"
        >
          <p className="text-xs text-zinc-600 uppercase tracking-widest">Or sign in now</p>
          <button 
            onClick={signInWithGoogle}
            className="flex items-center gap-3 px-6 py-3 bg-white text-black rounded-xl font-semibold hover:bg-zinc-200 transition-all"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="" />
            Sign in with Google
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="h-screen w-full flex bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Sidebar */}
      <AnimatePresence mode="wait">
        {isSidebarOpen && (
          <motion.aside
            initial={{ x: -300, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -300, opacity: 0 }}
            className="fixed md:relative z-40 w-72 h-full bg-zinc-900 border-r border-zinc-800 flex flex-col"
          >
            <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-lg">
                <BrainCircuit className="w-6 h-6 text-emerald-500" />
                <span>OmniAI</span>
              </div>
              <button onClick={() => setIsSidebarOpen(false)} className="md:hidden p-2 hover:bg-zinc-800 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4">
              <button
                onClick={createNewChat}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-500 rounded-xl font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="w-5 h-5" />
                New Chat
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-2 space-y-1 custom-scrollbar">
              {chats.map((chat) => (
                <div
                  key={chat.id}
                  onClick={() => {
                    setActiveChatId(chat.id);
                    setSelectedModel(chat.model);
                    if (window.innerWidth < 768) setIsSidebarOpen(false);
                  }}
                  className={cn(
                    "group flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all",
                    activeChatId === chat.id ? "bg-zinc-800 text-white" : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
                  )}
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="flex-1 truncate text-sm font-medium">{chat.title}</span>
                  <button
                    onClick={(e) => deleteChat(chat.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-400 transition-opacity"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-zinc-800 space-y-4">
              {user.isAnonymous && (
                <button 
                  onClick={signInWithGoogle}
                  className="w-full py-3 px-4 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-xl text-sm font-semibold flex items-center justify-center gap-3 transition-all"
                >
                  <img src="https://www.google.com/favicon.ico" className="w-4 h-4" alt="" />
                  Sign in with Google
                </button>
              )}
              
              <div className="flex items-center gap-3 p-2">
                <img src={user.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.uid}`} className="w-8 h-8 rounded-full border border-zinc-700" alt="" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{user.displayName || 'Guest User'}</p>
                  <p className="text-xs text-zinc-500 truncate">{user.email || 'Guest Session'}</p>
                </div>
                {!user.isAnonymous && (
                  <button onClick={logout} className="p-2 hover:bg-zinc-800 rounded-lg text-zinc-400 hover:text-white">
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-full relative">
        {/* Header */}
        <header className="h-16 border-b border-zinc-800 flex items-center justify-between px-4 bg-zinc-950/50 backdrop-blur-md z-30">
          <div className="flex items-center gap-4">
            {!isSidebarOpen && (
              <button onClick={() => setIsSidebarOpen(true)} className="p-2 hover:bg-zinc-900 rounded-lg">
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="flex items-center gap-2">
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value as ModelType)}
                className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-sm font-medium outline-none focus:ring-2 focus:ring-emerald-500/50"
              >
                <option value="gemini">Gemini 3 Flash</option>
                <option value="gemini-pro">Gemini 3.1 Pro</option>
                <option value="openai">ChatGPT (GPT-4o)</option>
                <option value="anthropic">Claude 3.5 Sonnet</option>
              </select>
            </div>
          </div>
          
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 uppercase tracking-widest">
            {(selectedModel === 'gemini' || selectedModel === 'gemini-pro') && <Sparkles className="w-3 h-3 text-blue-400" />}
            {selectedModel === 'openai' && <Zap className="w-3 h-3 text-emerald-400" />}
            {selectedModel === 'anthropic' && <Bot className="w-3 h-3 text-orange-400" />}
            <span>{selectedModel === 'gemini-pro' ? 'Gemini Pro' : selectedModel}</span>
          </div>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-6 custom-scrollbar">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-50">
              <div className="p-6 bg-zinc-900 rounded-full">
                <Sparkles className="w-12 h-12 text-emerald-500" />
              </div>
              <div className="space-y-1">
                <h2 className="text-xl font-semibold">Ready to chat?</h2>
                <p className="text-sm">Select a model and start a conversation.</p>
              </div>
            </div>
          ) : (
            messages.map((msg, i) => (
              <div
                key={msg.id || i}
                className={cn(
                  "flex gap-4 max-w-4xl mx-auto",
                  msg.role === 'user' ? "flex-row-reverse" : "flex-row"
                )}
              >
                <div className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                  msg.role === 'user' ? "bg-emerald-600" : "bg-zinc-800"
                )}>
                  {msg.role === 'user' ? <UserIcon className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
                </div>
                <div className={cn(
                  "flex flex-col gap-1",
                  msg.role === 'user' ? "items-end" : "items-start"
                )}>
                  <div className={cn(
                    "px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap",
                    msg.role === 'user' 
                      ? "bg-emerald-600 text-white rounded-tr-none" 
                      : "bg-zinc-900 text-zinc-200 border border-zinc-800 rounded-tl-none"
                  )}>
                    {msg.content}
                  </div>
                  <span className="text-[10px] text-zinc-600 font-mono">
                    {msg.createdAt?.toDate?.()?.toLocaleTimeString() || 'Just now'}
                  </span>
                </div>
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <div className="p-4 border-t border-zinc-800 bg-zinc-950">
          <form 
            onSubmit={sendMessage}
            className="max-w-4xl mx-auto relative"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(e);
                }
              }}
              placeholder={`Message ${selectedModel}...`}
              className="w-full bg-zinc-900 border border-zinc-800 rounded-2xl px-4 py-4 pr-14 text-sm outline-none focus:ring-2 focus:ring-emerald-500/50 resize-none max-h-48 custom-scrollbar"
              rows={1}
            />
            <button
              type="submit"
              disabled={!input.trim() || isSending}
              className="absolute right-3 bottom-3 p-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-zinc-800 disabled:text-zinc-600 rounded-xl transition-all"
            >
              <Send className={cn("w-5 h-5", isSending && "animate-pulse")} />
            </button>
          </form>
          <p className="text-center text-[10px] text-zinc-600 mt-2">
            OmniAI can make mistakes. Check important info.
          </p>
        </div>
      </main>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #27272a;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #3f3f46;
        }
      `}</style>
    </div>
  );
}
