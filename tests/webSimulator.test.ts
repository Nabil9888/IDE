import { describe, expect, it } from 'vitest';
import { simulateCompile, simulateRun } from '../src/services/webSimulator';
import { parseDiagnostics } from '../shared/errorParser';

const EXPECTED = 'Hello, AetherIDE!\nSum: 5\n';

describe('web preview simulator (demo project parity)', () => {
  it('runs the demo C++ file', () => {
    const code = `#include <iostream>
using namespace std;
int main() {
    int a = 2, b = 3;
    cout << "Hello, AetherIDE!" << endl;
    cout << "Sum: " << (a + b) << endl;
    return 0;
}`;
    expect(simulateRun('main.cpp', code, '').stdout).toBe(EXPECTED);
    expect(simulateCompile('main.cpp', code).ok).toBe(true);
  });

  it('runs the demo Python file', () => {
    const code = `name = "AetherIDE"
a = 2
b = 3
print(f"Hello, {name}!")
print("Sum:", a + b)`;
    expect(simulateRun('app.py', code, '').stdout).toBe(EXPECTED);
  });

  it('runs the demo Java file', () => {
    const code = `public class Main {
    public static void main(String[] args) {
        int a = 2, b = 3;
        System.out.println("Hello, AetherIDE!");
        System.out.println("Sum: " + (a + b));
    }
}`;
    expect(simulateRun('Main.java', code, '').stdout).toBe(EXPECTED);
  });

  it('flags the demo broken.cpp missing semicolon at the right line, through the real parser', () => {
    const code = `#include <iostream>
using namespace std;
int main() {
    int a = 2;
    int b = 3;
    cout << "Sum: " << (a + b)
    return 0;
}`;
    const sim = simulateCompile('broken.cpp', code);
    expect(sim.ok).toBe(false);
    const diags = parseDiagnostics(sim.rawText, 'cpp', '/demo/broken.cpp', '/demo');
    expect(diags[0]).toMatchObject({ line: 6, severity: 'error', fileName: 'broken.cpp' });
  });

  it('feeds stdin numbers into uninitialised C++ ints', () => {
    const code = `#include <iostream>
using namespace std;
int main() {
    int a, b;
    cin >> a >> b;
    cout << (a + b) << endl;
    return 0;
}`;
    expect(simulateRun('sum.cpp', code, '40 2').stdout).toBe('42\n');
  });
});
