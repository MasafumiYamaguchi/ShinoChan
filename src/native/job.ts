import { JOB_UUID, type JobAnswer, readJobAnswer } from '../door/client.js';
import { hasModule, nativeModule } from './host.js';

// The presses of 「止める」 and 「続ける」 on a job are the host's (android/.../Modules.kt
// JobModule, Sends.kt SendDoor.job): the PC takes a press only with the confirm mark on it,
// and only the host's own door sets that mark. The page says which job and which press, and
// gets the PC's status and body back; it never sets the mark, and a mini-app has no way here
// (docs/connection.md, 「仕事」).

type JobModule = {
  press(
    id: string,
    what: string,
    done: (code: number, body: string) => void,
  ): void;
};
const jobModule = () => nativeModule<JobModule>('ShinoJob');

export type JobPress = 'stop' | 'continue';

export const jobHost = {
  // This phone can press them: the PC is told so (can.jobs).
  get available() {
    return hasModule('ShinoJob');
  },
  // 'unsupported': no host, or one without the module (Lynx Explorer, the web shots).
  // 'invalid': not a job id.
  press(
    id: string,
    what: JobPress,
  ): Promise<JobAnswer | 'unsupported' | 'invalid'> {
    if (!JOB_UUID.test(id)) return Promise.resolve('invalid');
    const m = jobModule();
    if (!m) return Promise.resolve('unsupported');
    return new Promise((resolve) =>
      m.press(id, what, (code, body) =>
        resolve(readJobAnswer(Number(code), String(body ?? ''))),
      ),
    );
  },
};
