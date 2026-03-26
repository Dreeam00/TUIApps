import React, { useState } from 'react';
import { render, Text, Box, useInput } from 'ink';
import { evaluate, fraction, format } from 'mathjs';

const HELP_CATEGORIES = [
  { name: 'Controls', items: ['[Tab] Toggle Mode', '[Esc] Exit', '[:] Clear'] },
  { name: 'Algebra', items: ['3(x+2)=21 (Solver)', 'simplify(2x + 3x)'] },
  { name: 'Examples', items: ['1/2 + 3/4', 'e^(i*pi)', 'sin(pi/4)'] },
];

const Calculator = () => {
  const [input, setInput] = useState('');
  const [result, setResult] = useState('');
  const [history, setHistory] = useState([]);
  const [mode, setMode] = useState('notebook'); // 'ascii' or 'notebook'
  const [scope] = useState({});

  // 記号を綺麗な数学記号に置換する共通関数
  const beautify = (str) => {
    if (!str) return '';
    return str.toString()
      .replace(/\^ ?2/g, '²')
      .replace(/\^ ?3/g, '³')
      .replace(/\^ ?n/g, 'ⁿ')
      .replace(/pi/g, 'π')
      .replace(/sqrt/g, '√')
      // mathjsが返してくる可能性のあるアスタリスクも置換
      .replace(/\*/g, '·')
      .replace(/\//g, '÷');
  };

  // ノート式レンダラー
  const renderNotebookResult = (res) => {
    if (!res || res === 'Error') return <Text color="white">{res}</Text>;

    try {
      // 数値が分数の場合 (1.5 -> 3/2)
      const f = fraction(res);
      if (f.d !== 1 && f.d < 100000) { // 精度が低すぎる分数は避ける
        const numStr = beautify(f.s * f.n);
        const denStr = beautify(f.d);
        const width = Math.max(numStr.length, denStr.length);
        const line = '─'.repeat(width + 2);
        
        return (
          <Box flexDirection="column" alignItems="center">
            <Text color="white">{numStr}</Text>
            <Text color="cyan">{line}</Text>
            <Text color="white">{denStr}</Text>
          </Box>
        );
      }
    } catch (e) {
      // 分数変換できない場合はそのまま beautify へ
    }

    return <Text color="white" bold>{beautify(res)}</Text>;
  };

  useInput((inputKey, key) => {
    if (key.tab) {
      setMode(prev => prev === 'ascii' ? 'notebook' : 'ascii');
      return;
    }

    if (key.return) {
      if (input.trim() === '') return;
      try {
        let formattedRes = '';
        if (input.includes('=')) {
          const parts = input.split('=');
          const equation = `(${parts[0]}) - (${parts[1]})`;
          const f0 = evaluate(equation, { x: 0 });
          const f1 = evaluate(equation, { x: 1 });
          const slope = f1 - f0;
          formattedRes = slope !== 0 ? (-f0 / slope).toString() : (f0 === 0 ? 'Infinite' : 'No solution');
        } else {
          const res = evaluate(input, scope);
          formattedRes = format(res, { precision: 10 });
        }
        
        setResult(formattedRes);
        setHistory(prev => [...prev.slice(-5), { q: input, a: formattedRes }]);
        setInput('');
      } catch (err) {
        setResult('Error');
      }
    } else if (key.backspace || key.delete) {
      setInput(prev => prev.slice(0, -1));
    } else if (key.escape) {
      process.exit();
    } else if (inputKey === ':') {
      setInput('');
      setResult('');
    } else if (!key.ctrl && !key.meta && inputKey.length === 1) {
      setInput(prev => prev + inputKey);
    }
  });

  return (
    <Box flexDirection="column" padding={1} borderStyle="double" borderColor="cyan" width={80}>
      <Box justifyContent="space-between" marginBottom={1}>
        <Text bold color="white" backgroundColor="blue"> 🧪 CALCER PRO </Text>
        <Box>
          <Text color="gray">Mode: </Text>
          <Text backgroundColor={mode === 'notebook' ? 'green' : 'gray'} color="white"> NOTEBOOK </Text>
          <Text color="gray"> / </Text>
          <Text backgroundColor={mode === 'ascii' ? 'green' : 'gray'} color="white"> ASCII </Text>
        </Box>
      </Box>

      <Box flexDirection="row">
        <Box flexDirection="column" width="65%" paddingRight={2}>
          <Box flexDirection="column" minHeight={12} borderStyle="round" borderColor="gray" paddingX={1}>
            <Text color="gray" dimColor italic>History:</Text>
            {history.map((h, i) => (
              <Box key={i} flexDirection="column" marginBottom={1}>
                <Box flexDirection="row">
                  <Text color="blue">❯ </Text>
                  <Text color="blue">{mode === 'notebook' ? beautify(h.q) : h.q}</Text>
                </Box>
                <Box paddingLeft={2}>
                  <Text color="green">= {mode === 'notebook' ? beautify(h.a) : h.a}</Text>
                </Box>
              </Box>
            ))}
          </Box>

          <Box marginTop={1} flexDirection="column">
            <Text color="yellow" bold>INPUT:</Text>
            <Box borderStyle="single" borderColor="yellow" paddingX={1}>
              <Text color="white">
                {mode === 'notebook' ? beautify(input) : input}
              </Text>
              <Text color="white" bold>█</Text>
            </Box>
          </Box>

          <Box marginTop={1} minHeight={4}>
            <Text color="magenta" bold>RESULT: </Text>
            <Box paddingLeft={2}>
              {mode === 'notebook' ? renderNotebookResult(result) : <Text color="white" bold>{result}</Text>}
            </Box>
          </Box>
        </Box>

        <Box flexDirection="column" width="35%" borderStyle="round" borderColor="blue" paddingX={1}>
          <Text bold color="cyan" underline>REFERENCE</Text>
          {HELP_CATEGORIES.map((cat, i) => (
            <Box key={i} flexDirection="column" marginTop={1}>
              <Text color="yellow" bold>[{cat.name}]</Text>
              {cat.items.map((item, j) => (
                <Text key={j} dimColor size="small">· {item}</Text>
              ))}
            </Box>
          ))}
        </Box>
      </Box>

      <Box marginTop={1} backgroundColor="gray">
        <Text color="black"> [Tab] Toggle Mode | [:] Clear | [Esc] Exit </Text>
      </Box>
    </Box>
  );
};

render(<Calculator />);
