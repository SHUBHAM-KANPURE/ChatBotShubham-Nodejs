import express, { type Express } from 'express';
import helmet from 'helmet';
import { authMiddleware, type AuthProvider } from './middleware/auth.middleware';
import { createErrorHandler, notFoundHandler } from './middleware/error.middleware';
import { validate } from './middleware/validate.middleware';
import { asyncHandler } from './utils/async-handler';
import { ChatController } from './modules/chats/chat.controller';
import { chatRoutes } from './modules/chats/chat.routes';
import type { ChatRepository } from './modules/chats/chat.repository';
import { ChatService } from './modules/chats/chat.service';
import { MessageController } from './modules/messages/message.controller';
import type { MessageStore } from './modules/messages/message.repository';
import { messageRoutes } from './modules/messages/message.routes';
import { MessageService } from './modules/messages/message.service';
import type { ReceiptStore } from './modules/receipts/receipt.repository';
import { ReceiptService } from './modules/receipts/receipt.service';
import { UserController } from './modules/users/user.controller';
import type { UserRepository } from './modules/users/user.repository';
import { userRoutes } from './modules/users/user.routes';
import { UserService } from './modules/users/user.service';
import { createUserSchema } from './modules/users/user.validation';

export interface AppDeps {
  userRepo: UserRepository;
  chatRepo: ChatRepository;
  messageStore: MessageStore;
  receiptStore: ReceiptStore;
  authProvider: AuthProvider;
  /** Mounts POST /users (dev bootstrap). Never enable in production: user lifecycle belongs to your identity system. */
  enableUserBootstrap: boolean;
  logger?: Pick<Console, 'error'>;
}

/** Composition root: wires repositories -> services -> controllers -> routes. No globals, so tests can inject fakes. */
export function createApp(deps: AppDeps): Express {
  const chatService = new ChatService(deps.chatRepo, deps.userRepo);
  const messageService = new MessageService(chatService, deps.chatRepo, deps.messageStore, deps.logger);
  const receiptService = new ReceiptService(chatService, deps.messageStore, deps.receiptStore);
  const userService = new UserService(deps.userRepo, deps.chatRepo, deps.messageStore);

  const chatController = new ChatController(chatService);
  const messageController = new MessageController(messageService, receiptService);
  const userController = new UserController(userService);

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => {
    res.json({ success: true, status: 'ok' });
  });

  const auth = authMiddleware(deps.authProvider);
  app.use('/chat', auth, chatRoutes(chatController), messageRoutes(messageController));
  app.use('/user', auth, userRoutes(userController));
  if (deps.enableUserBootstrap) {
    app.post('/users', validate(createUserSchema), asyncHandler(userController.create));
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.logger));
  return app;
}
