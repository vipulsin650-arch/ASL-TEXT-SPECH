
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { AppStatus, TranscriptionEntry } from '../types';

interface LiveSignInterpreterProps {
  status: AppStatus;
  onStatusChange: (status: AppStatus, error?: string) => void;
}

// Helpers for encoding/decoding as per requirements
const decode = (base64: string) => {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

const encode = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

export const LiveSignInterpreter: React.FC<LiveSignInterpreterProps> = ({ status, onStatusChange }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [history, setHistory] = useState<TranscriptionEntry[]>([]);
  const [activeTranscription, setActiveTranscription] = useState<string>('');
  
  // Audio context and session refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const frameIntervalRef = useRef<number | null>(null);
  const sessionRef = useRef<any>(null);

  const stopInterpreter = useCallback(() => {
    if (sessionRef.current) {
      // In a real scenario, you'd close the session. Assuming simple clean-up.
      sessionRef.current = null;
    }
    if (frameIntervalRef.current) {
      clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(track => track.stop());
      videoRef.current.srcObject = null;
    }
    onStatusChange(AppStatus.IDLE);
  }, [onStatusChange]);

  const startInterpreter = async () => {
    try {
      onStatusChange(AppStatus.CONNECTING);
      
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { width: 1280, height: 720, facingMode: 'user' },
        audio: true 
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      const outputNode = audioContextRef.current.createGain();
      outputNode.connect(audioContextRef.current.destination);

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          outputAudioTranscription: {},
          systemInstruction: "You are an expert American Sign Language (ASL) interpreter. Watch the user's hand gestures via the video frames. When you detect a sign, translate it into spoken English clearly and concisely. If the sign is complex, describe it briefly. Keep the response snappy for real-time interaction.",
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } }
          }
        },
        callbacks: {
          onopen: () => {
            onStatusChange(AppStatus.ACTIVE);
            
            // Start streaming video frames
            frameIntervalRef.current = window.setInterval(() => {
              if (canvasRef.current && videoRef.current && videoRef.current.videoWidth) {
                const ctx = canvasRef.current.getContext('2d');
                if (ctx) {
                  canvasRef.current.width = videoRef.current.videoWidth;
                  canvasRef.current.height = videoRef.current.videoHeight;
                  ctx.drawImage(videoRef.current, 0, 0);
                  
                  canvasRef.current.toBlob(async (blob) => {
                    if (blob && sessionRef.current) {
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        const base64Data = (reader.result as string).split(',')[1];
                        sessionRef.current.sendRealtimeInput({
                          media: { data: base64Data, mimeType: 'image/jpeg' }
                        });
                      };
                      reader.readAsDataURL(blob);
                    }
                  }, 'image/jpeg', 0.6);
                }
              }
            }, 800); // Send frame roughly every 800ms for balance of speed and bandwidth
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle Transcription
            if (message.serverContent?.outputTranscription) {
              const text = message.serverContent.outputTranscription.text;
              setActiveTranscription(prev => prev + text);
            }

            if (message.serverContent?.turnComplete) {
              setActiveTranscription(prev => {
                if (prev.trim()) {
                  setHistory(h => [
                    ...h, 
                    { id: Date.now().toString(), type: 'model', text: prev, timestamp: Date.now() }
                  ].slice(-5));
                }
                return '';
              });
            }

            // Handle Audio Output
            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio && audioContextRef.current) {
              const ctx = audioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              
              const audioBuffer = await decodeAudioData(
                decode(base64Audio),
                ctx,
                24000,
                1
              );

              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(outputNode);
              source.addEventListener('ended', () => activeSourcesRef.current.delete(source));
              
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              activeSourcesRef.current.add(source);
            }

            // Handle Interrupts
            if (message.serverContent?.interrupted) {
              activeSourcesRef.current.forEach(s => s.stop());
              activeSourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }
          },
          onerror: (e) => {
            console.error('Gemini Live Error:', e);
            onStatusChange(AppStatus.ERROR, 'Connection encountered an error. Please refresh.');
          },
          onclose: () => {
            onStatusChange(AppStatus.IDLE);
          }
        }
      });

      sessionRef.current = await sessionPromise;

    } catch (err: any) {
      console.error('Failed to start interpreter:', err);
      onStatusChange(AppStatus.ERROR, err.message || 'Could not access camera or microphone.');
    }
  };

  useEffect(() => {
    return () => stopInterpreter();
  }, [stopInterpreter]);

  return (
    <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Video Feed Section */}
      <div className="lg:col-span-2 flex flex-col gap-4">
        <div className="relative aspect-video rounded-3xl overflow-hidden bg-slate-900 border-2 border-slate-800 shadow-2xl">
          <video 
            ref={videoRef}
            autoPlay 
            playsInline 
            muted 
            className="w-full h-full object-cover scale-x-[-1]"
          />
          
          {status === AppStatus.IDLE && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/80 backdrop-blur-sm transition-all">
              <div className="w-20 h-20 bg-indigo-600 rounded-full flex items-center justify-center mb-4 animate-pulse">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-10 h-10 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
              </div>
              <p className="text-xl font-medium text-slate-300">Ready to translate ASL</p>
              <p className="text-slate-500 text-sm mt-2 max-w-xs text-center px-4">
                Grant camera access to start the real-time sign language interpreter.
              </p>
            </div>
          )}

          {status === AppStatus.CONNECTING && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/60 backdrop-blur-sm">
              <div className="flex space-x-2">
                <div className="w-4 h-4 bg-indigo-500 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                <div className="w-4 h-4 bg-indigo-500 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                <div className="w-4 h-4 bg-indigo-500 rounded-full animate-bounce"></div>
              </div>
              <p className="text-slate-300 mt-4 font-medium">Initializing AI Engine...</p>
            </div>
          )}

          {/* Canvas hidden - used for frame extraction */}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="flex items-center justify-center gap-4">
          {status === AppStatus.IDLE || status === AppStatus.ERROR ? (
            <button
              onClick={startInterpreter}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-4 px-8 rounded-full shadow-lg shadow-indigo-500/30 flex items-center gap-2 transition-all active:scale-95"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              Start Session
            </button>
          ) : (
            <button
              onClick={stopInterpreter}
              className="bg-red-600 hover:bg-red-700 text-white font-bold py-4 px-8 rounded-full shadow-lg shadow-red-500/30 flex items-center gap-2 transition-all active:scale-95"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
              </svg>
              End Session
            </button>
          )}
        </div>
      </div>

      {/* History and Transcription Section */}
      <div className="flex flex-col h-full gap-4 min-h-[400px]">
        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 flex-1 flex flex-col shadow-xl">
          <h2 className="text-lg font-bold text-indigo-400 mb-4 flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
            </svg>
            Interpreter Log
          </h2>
          
          <div className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar">
            {history.length === 0 && !activeTranscription && (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 text-center">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-12 h-12 mb-2 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p>Waiting for gestures...</p>
              </div>
            )}

            {history.map((entry) => (
              <div key={entry.id} className="bg-slate-800/40 p-4 rounded-2xl border border-slate-700/50 animate-in fade-in slide-in-from-bottom-2">
                <p className="text-slate-100">{entry.text}</p>
                <span className="text-[10px] uppercase tracking-wider text-slate-500 mt-2 block">
                  {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
            ))}

            {activeTranscription && (
              <div className="bg-indigo-600/20 p-4 rounded-2xl border border-indigo-500/30 animate-pulse">
                <p className="text-indigo-100">{activeTranscription}<span className="inline-block w-1.5 h-4 bg-indigo-400 ml-1 animate-ping">|</span></p>
                <span className="text-[10px] uppercase tracking-wider text-indigo-400 mt-2 block font-bold">Interpreting...</span>
              </div>
            )}
          </div>
        </div>

        <div className="bg-indigo-600/10 border border-indigo-500/20 rounded-2xl p-4">
          <p className="text-xs text-indigo-300 font-medium uppercase tracking-widest mb-2">Instructions</p>
          <ul className="text-sm text-slate-400 space-y-2">
            <li className="flex items-start gap-2">
              <span className="text-indigo-400 font-bold">•</span>
              Ensure your hands are clearly visible in the frame.
            </li>
            <li className="flex items-start gap-2">
              <span className="text-indigo-400 font-bold">•</span>
              Maintain good lighting for better recognition.
            </li>
            <li className="flex items-start gap-2">
              <span className="text-indigo-400 font-bold">•</span>
              Perform gestures at a normal conversational pace.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
