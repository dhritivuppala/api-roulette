import fs from 'fs-extra';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

export interface Message {
  id: string;
  type: 'user' | 'ai' | 'system';
  content: string;
  timestamp: Date;
  sender?: string;
}

export interface BrainstormRoom {
  id: string;
  code: string;
  createdAt: Date;
  participants: string[];
  messages: Message[];
}

class BrainstormStore {
  private rooms: Map<string, BrainstormRoom> = new Map();
  private readonly filePath: string;

  constructor() {
    this.filePath = path.join(process.cwd(), 'data', 'brainstormRooms.json');
    this.ensureDataDir();
    this.loadAll();
  }

  private ensureDataDir() {
    const dataDir = path.dirname(this.filePath);
    if (!fs.existsSync(dataDir)) {
      fs.ensureDirSync(dataDir);
    }
  }

  private loadAll() {
    try {
      if (fs.existsSync(this.filePath)) {
        const data = fs.readJsonSync(this.filePath);
        Object.entries(data).forEach(([code, room]: [string, any]) => {
          // Convert timestamp strings back to Date objects
          const processedRoom = {
            ...room,
            createdAt: new Date(room.createdAt),
            messages: room.messages.map((msg: any) => ({
              ...msg,
              timestamp: new Date(msg.timestamp)
            }))
          };
          this.rooms.set(code, processedRoom);
        });
        console.log(`✓ Loaded ${this.rooms.size} brainstorm rooms from persistence`);
      }
    } catch (error) {
      console.error('Error loading brainstorm rooms:', error);
    }
  }

  private saveAll() {
    try {
      const data: Record<string, any> = {};
      this.rooms.forEach((room, code) => {
        data[code] = room;
      });
      fs.writeJsonSync(this.filePath, data, { spaces: 2 });
    } catch (error) {
      console.error('Error saving brainstorm rooms:', error);
    }
  }

  getRoom(code: string): BrainstormRoom | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  createRoom(code: string): BrainstormRoom {
    const room: BrainstormRoom = {
      id: uuidv4(),
      code: code.toUpperCase(),
      createdAt: new Date(),
      participants: [],
      messages: [
        {
          id: uuidv4(),
          type: 'system',
          content: `Welcome to Brainstorm Room ${code}! This is your collaborative space for AI-powered project planning and API discovery.`,
          timestamp: new Date(),
          sender: 'System'
        }
      ]
    };
    this.rooms.set(code.toUpperCase(), room);
    this.saveAll();
    return room;
  }

  saveRoom(room: BrainstormRoom) {
    this.rooms.set(room.code.toUpperCase(), room);
    this.saveAll();
  }

  getAllRooms(): BrainstormRoom[] {
    return Array.from(this.rooms.values());
  }
}

export const brainstormStore = new BrainstormStore();
