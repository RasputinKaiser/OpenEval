/** Prepare only the isolated .test-data/replay-browser source. Never touches real sessions. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('.test-data/replay-browser');
const traces = path.join(root, 'traces');
fs.mkdirSync(traces, {recursive:true});
fs.mkdirSync(path.join(root, 'harnesses'), {recursive:true});
function write(name, records) { fs.writeFileSync(path.join(traces, name), records.map(r=>JSON.stringify(r)).join('\n')+'\n'); }
write("demo.jsonl", [
  {
    "type": "session_meta",
    "timestamp": "2026-09-27T14:00:00+00:00",
    "payload": {
      "id": "replay-demo",
      "cwd": "/tmp/replay-demo",
      "thread_name": "Checkout recovery \u00b7 synthetic replay"
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:01+00:00",
    "payload": {
      "type": "user_message",
      "message": "Repair the checkout validation and verify the result."
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:03+00:00",
    "payload": {
      "type": "agent_message",
      "message": "I will inspect the checkout flow, reproduce the failing validation, and run the targeted checks."
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:05+00:00",
    "payload": {
      "type": "function_call",
      "call_id": "read-1",
      "name": "read_file",
      "arguments": "{\"path\":\"src/checkout.ts\"}"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:07+00:00",
    "payload": {
      "type": "function_call_output",
      "call_id": "read-1",
      "output": "export function total(items) { return items.reduce((sum, item) => sum + item.price); }"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:10+00:00",
    "payload": {
      "type": "function_call",
      "call_id": "test-1",
      "name": "exec_command",
      "arguments": "{\"cmd\":\"npm test -- checkout\"}"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:13+00:00",
    "payload": {
      "type": "function_call_output",
      "call_id": "test-1",
      "output": "Exit code: 1\nTypeError: Reduce of empty array with no initial value"
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:16+00:00",
    "payload": {
      "type": "agent_message",
      "message": "The empty-cart branch needs an explicit initial value. The child reviewer is checking boundary cases."
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:18+00:00",
    "payload": {
      "type": "function_call",
      "call_id": "edit-1",
      "name": "apply_patch",
      "arguments": "- return items.reduce((sum, item) => sum + item.price);\n+ return items.reduce((sum, item) => sum + item.price, 0);"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:19+00:00",
    "payload": {
      "type": "function_call_output",
      "call_id": "edit-1",
      "output": "Patch applied to src/checkout.ts"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:40+00:00",
    "payload": {
      "type": "function_call",
      "call_id": "test-2",
      "name": "exec_command",
      "arguments": "{\"cmd\":\"npm test -- checkout\"}"
    }
  },
  {
    "type": "response_item",
    "timestamp": "2026-09-27T14:00:44+00:00",
    "payload": {
      "type": "function_call_output",
      "call_id": "test-2",
      "output": "Exit code: 0\n8 tests passed"
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:46+00:00",
    "payload": {
      "type": "agent_message",
      "message": "The empty-cart failure is fixed. Eight focused tests passed; browser checkout behavior has not been exercised."
    }
  }
]);
write("child.jsonl", [
  {
    "type": "session_meta",
    "timestamp": "2026-09-27T14:00:12+00:00",
    "payload": {
      "id": "replay-child",
      "cwd": "/tmp/replay-demo",
      "source": {
        "subagent": {
          "thread_spawn": {
            "parent_thread_id": "replay-demo",
            "agent_nickname": "Boundary reviewer"
          }
        }
      }
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:14+00:00",
    "payload": {
      "type": "user_message",
      "message": "Review empty and one-item checkout behavior."
    }
  },
  {
    "type": "event_msg",
    "timestamp": "2026-09-27T14:00:21+00:00",
    "payload": {
      "type": "agent_message",
      "message": "Confirmed: the empty list requires an initial accumulator. The one-item branch remains consistent."
    }
  }
]);
write('orphan.jsonl',[{type:'session_meta',timestamp:'2026-09-27T14:00:00Z',payload:{id:'replay-orphan',source:{subagent:{thread_spawn:{parent_thread_id:'missing-parent',agent_nickname:'Orphan fixture'}}}}},{type:'event_msg',timestamp:'2026-09-27T14:00:01Z',payload:{type:'user_message',message:'Synthetic missing-parent evidence'}}]);
write('large.jsonl', [{type:'session_meta',timestamp:'2026-09-27T00:00:00Z',payload:{id:'replay-large',cwd:'/tmp/replay-large',thread_name:'Large synthetic replay'}}, ...Array.from({length:12000}, (_,i)=>({type:'event_msg',timestamp:'2026-09-27T00:00:01Z',payload:{type:'user_message',message:`Event ${i}: ${'bounded evidence '.repeat(128)}`}}))]);
fs.writeFileSync(path.join(root,'harnesses','replay-fixture.harness.json'), JSON.stringify({id:'replay-fixture',label:'Replay validation fixture',binNames:['false'],parser:'text',argTemplate:[],liveTrace:{format:'codex-sessions',roots:[traces],maxDepth:2}},null,2));
console.log('Prepared isolated replay fixtures at '+root);
