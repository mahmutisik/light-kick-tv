"""Conservative JavaScript shrinking for the TV package: removes comments, indentation and blank
lines, nothing else. Line breaks stay where they were, so automatic semicolon insertion and the
code's meaning can't change; names are not shortened. (A full minifier would need a download for
a few milliseconds more: see the comment in build.py.)

Usage as a module: shrink(source) -> source. As a script: python scripts/jsmin.py file.js
"""
import sys

# After these characters (or at the start), a "/" begins a regular expression, not a division.
REGEX_AFTER = set('(,=:[!&|?{};+-*%<>~^')
REGEX_WORDS = {'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof'}


def shrink(src):
    out = []
    i, n = 0, len(src)
    last = ''        # last significant character written (not whitespace)
    word = ''        # identifier being written / just written

    def emit(s):
        nonlocal last, word
        out.append(s)
        for ch in s:
            if ch.isspace():
                if word:
                    pass
                continue
            if ch.isalnum() or ch in '_$':
                word = word + ch if (last.isalnum() or last in '_$') else ch
            else:
                word = ''
            last = ch

    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ''
        if c in '"\'':
            j = i + 1
            while j < n and src[j] != c:
                if src[j] == '\\':
                    j += 1
                elif src[j] == '\n':
                    raise ValueError('unterminated string at %d' % i)
                j += 1
            emit(src[i:j + 1])
            i = j + 1
        elif c == '`':
            raise ValueError('template literal at %d (not ES5)' % i)
        elif c == '/' and nxt == '/':
            j = src.find('\n', i)
            i = n if j < 0 else j          # keep the line break
        elif c == '/' and nxt == '*':
            j = src.find('*/', i + 2)
            if j < 0:
                raise ValueError('unterminated comment at %d' % i)
            body = src[i:j + 2]
            emit('\n' if '\n' in body else ' ')
            i = j + 2
        elif c == '/' and (last == '' or last in REGEX_AFTER or (word in REGEX_WORDS and last.isalpha())):
            j, in_class = i + 1, False
            while j < n:
                d = src[j]
                if d == '\\':
                    j += 2
                    continue
                if d == '\n':
                    raise ValueError('unterminated regex at %d' % i)
                if in_class:
                    if d == ']':
                        in_class = False
                elif d == '[':
                    in_class = True
                elif d == '/':
                    break
                j += 1
            j += 1
            while j < n and (src[j].isalpha()):
                j += 1                     # flags
            emit(src[i:j])
            i = j
        else:
            emit(c)
            i += 1

    lines = [l.strip() for l in ''.join(out).split('\n')]
    return '\n'.join(l for l in lines if l) + '\n'


if __name__ == '__main__':
    for path in sys.argv[1:]:
        src = open(path, encoding='utf-8').read()
        res = shrink(src)
        print('%s: %d -> %d bytes' % (path, len(src.encode('utf-8')), len(res.encode('utf-8'))))
