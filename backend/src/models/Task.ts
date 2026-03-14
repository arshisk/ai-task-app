import mongoose, { Schema, Document, Types } from 'mongoose';

export interface ITask extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  inputText: string;
  operation: 'uppercase' | 'lowercase' | 'reverse' | 'word_count';
  status: 'pending' | 'running' | 'success' | 'failed';
  result?: string;
  logs: string[];
  createdAt: Date;
  updatedAt: Date;
}

const TaskSchema = new Schema<ITask>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    inputText: {
      type: String,
      required: true,
    },
    operation: {
      type: String,
      required: true,
      enum: ['uppercase', 'lowercase', 'reverse', 'word_count'],
    },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'running', 'success', 'failed'],
      default: 'pending',
    },
    result: {
      type: String,
    },
    logs: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

TaskSchema.index({ userId: 1, status: 1 });
TaskSchema.index({ status: 1, createdAt: 1 });
TaskSchema.index({ createdAt: -1 });

const Task = mongoose.model<ITask>('Task', TaskSchema);

export default Task;
