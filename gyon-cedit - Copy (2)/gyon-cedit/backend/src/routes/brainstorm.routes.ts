import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { brainstormStore } from '../services/brainstorm.store';

const router = Router();

/**
 * @route POST /api/brainstorm/create
 * @desc Create a new brainstorm room
 */
router.post('/create', (_req: Request, res: Response) => {
  try {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    const room = brainstormStore.createRoom(code);

    res.json({
      success: true,
      room: {
        id: room.id,
        code: room.code,
        createdAt: room.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating brainstorm room:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create brainstorm room'
    });
  }
});

/**
 * @route POST /api/brainstorm/join
 * @desc Join an existing brainstorm room
 */
router.post('/join', (req: Request, res: Response) => {
  try {
    const { code, username } = req.body;

    if (!code || typeof code !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Room code is required'
      });
    }

    const room = brainstormStore.getRoom(code.toUpperCase());

    if (!room) {
      return res.status(404).json({
        success: false,
        error: 'Room not found'
      });
    }

    // Add participant if username provided and not already there
    if (username && !room.participants.includes(username)) {
      room.participants.push(username);

      // Add system message
      room.messages.push({
        id: uuidv4(),
        type: 'system',
        content: `${username} joined the room`,
        timestamp: new Date(),
        sender: 'System'
      });

      brainstormStore.saveRoom(room);
    }

    res.json({
      success: true,
      room: {
        id: room.id,
        code: room.code,
        createdAt: room.createdAt,
        participantCount: room.participants.length,
        participants: room.participants
      }
    });
    return;
  } catch (error) {
    console.error('Error joining brainstorm room:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to join brainstorm room'
    });
    return;
  }
});

/**
 * @route GET /api/brainstorm/:code/messages
 * @desc Get messages from a brainstorm room
 */
router.get('/:code/messages', (req: Request, res: Response) => {
  try {
    const { code } = req.params;
    const room = brainstormStore.getRoom(code.toUpperCase());

    if (!room) {
      return res.status(404).json({
        success: false,
        error: 'Room not found'
      });
    }

    res.json({
      success: true,
      messages: room.messages,
      participantCount: room.participants.length
    });
    return;
  } catch (error) {
    console.error('Error fetching messages:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch messages'
    });
    return;
  }
});

/**
 * @route POST /api/brainstorm/:code/message
 * @desc Send a message to a brainstorm room
 */
router.post('/:code/message', async (req: Request, res: Response) => {
  try {
    const { code } = req.params;
    const { content, sender } = req.body;

    if (!content || typeof content !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Message content is required'
      });
    }

    const room = brainstormStore.getRoom(code.toUpperCase());

    if (!room) {
      return res.status(404).json({
        success: false,
        error: 'Room not found'
      });
    }

    const message = {
      id: uuidv4(),
      type: 'user' as const,
      content,
      timestamp: new Date(),
      sender: sender || 'Anonymous'
    };

    room.messages.push(message);
    brainstormStore.saveRoom(room);

    res.json({
      success: true,
      messages: [message]
    });
    return;
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to send message'
    });
    return;
  }
});

export default router;