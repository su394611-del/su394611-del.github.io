#!/usr/bin/env python3
"""Puts Mermaid diagrams from each project's GitHub wiki on its project page.

Usage (one folder holding every site clone, and one holding every wiki clone):
  python3 tools/diagrams/build.py --root ROOT --wikis WIKIS [--sizes sizes.json]

ROOT/<repo>     the branch that GitHub Pages publishes
WIKIS/<repo>    a clone of https://github.com/su394611-del/<repo>.wiki.git
sizes.json      {"<repo>:<page>:<n>": [width, height]}, the drawn size, used to reserve space

Change a diagram in the wiki, then run this again. The block between the
diagrams:start and diagrams:end comments is replaced.
"""
import argparse, html, json, re, sys
from pathlib import Path

ASSETS = '/assets/diagrams/'
VERSION = '20261230-1'
GH = 'https://github.com/su394611-del/'

# repo: (page file, text the block goes after or before, [(tab, wiki page, nth diagram, caption)])
SITES = {
    'RAG-service': ('docs/index.html', 'after:<div class="architecture"', [
        ('System', 'System-Architecture', 0, 'How a query passes the API checks, guards, cache and tenant-filtered search before excerpts are returned.'),
        ('Classes', 'Low-Level-Design', 0, 'The Python classes behind the service, with their main fields and methods.'),
        ('Query sequence', 'Low-Level-Design', 1, 'The order of calls for one query, including blocked requests and cache hits.')]),
    'Multi-agents-using-LangGraph': ('docs/index.html', 'after:<div class="architecture-layout"', [
        ('System', 'System-Architecture', 0, 'How the command line and notebook reach the 18 example functions and LangGraph.'),
        ('Conditional routing', 'Conditional-Routing', 0, 'The numerical example: one node adds 10, then a router picks multiply or subtract.'),
        ('HR and IT subgraph', 'Subgraph-Wrapper', 0, 'An HR graph calls a separate IT graph and maps the state between them.'),
        ('Run sequence', 'Execution-Flow', 0, 'What happens when you run the offline examples from the command line.')]),
    'Parallel-LLM-Inference': ('docs/index.html', 'after:<div class="arch-grid"', [
        ('System', 'System-Architecture', 0, 'The path from input records to ordered output through two workers.'),
        ('One model per GPU', 'GPU-Deployment', 0, 'Each GPU holds a complete copy of the model in its own memory.'),
        ('Run sequence', 'Request-Sequence', 0, 'How the parent process, queues and workers cooperate during a run.')]),
    'Distributed-Data-Parallel-Processing': ('docs/index.html', 'after:<div class="flowgrid"', [
        ('Two-rank training', 'System-Architecture', 1, 'Two processes train full copies of the model and average their gradients.'),
        ('Components', 'Low-Level-Design', 0, 'The dataset, sampler, model and optimizer classes, and how they connect.'),
        ('Training step', 'Runtime-Sequence', 0, 'One training step across two ranks, from launch to checkpoint.')]),
    'Pre-training-and-Fine-tuning': ('docs/index.html', 'after:<div class="arch-overview"', [
        ('System', 'High-Level-Design', 0, 'The Qwen LoRA workflow and the separate TRL workflow, side by side.'),
        ('LoRA update', 'Low-Level-Design', 1, 'Where the trainable low-rank matrices sit next to the frozen weights.'),
        ('Qwen LoRA sequence', 'Qwen-LoRA', 0, 'A Qwen run, from checking the data to saving the adapter.'),
        ('SFT to DPO sequence', 'SFT-to-DPO', 0, 'The TRL run: supervised fine-tuning first, then DPO against a frozen reference.')]),
    'LLM-from-scratch': ('docs/index.html', 'after:<div class="architecture"', [
        ('Model pipeline', 'System-Architecture', 1, 'From review text to two class scores, with one encoder layer opened up.'),
        ('Attention', 'Attention-Mechanism', 0, 'Multi-head self-attention, with the manual and built-in PyTorch paths.'),
        ('Classes', 'Low-Level-Design', 0, 'The Python classes and how they are composed.'),
        ('Training loop', 'Training-Workflow', 0, 'Training, validation, checkpointing and the final test run.')]),
    'Full-Fine-Training-Pre-Training-Mid-Training': ('docs/index.html', 'after:<div class="arch-overview"', [
        ('System', 'Architecture-HLD', 0, 'Both experiments, from the 30 labeled tickets to the comparison.'),
        ('Function calls', 'Architecture-LLD', 0, 'Which function feeds which, from raw data to classify_query().'),
        ('Training sequence', 'Training-Sequence', 0, 'The full fine-tuning run, step by step.')]),
    'Transformers-Training': ('docs/index.html', 'end-of-section:workflow', [
        ('System', 'System-Architecture', 0, 'Full fine-tuning and the frozen-backbone comparison, from data to inference.'),
        ('Control flow', 'Low-Level-Design', 1, 'The order in which the script runs its functions.'),
        ('Training sequence', 'DistilBERT-Workflow', 0, 'How the data, tokenizer, model and Trainer interact during training.')]),
    'Stock-market-trading-Application-using-MCP-langchain-langgraph': ('index.html', 'after:<div class="arch-panel"', [
        ('System', 'System-Architecture', 0, 'How a request reaches the demo model or a live model, the graph and the tools. Prices, news and trades are simulated.'),
        ('MCP servers', 'MCP-Integration', 0, 'The two local MCP servers and how the client connects to each.'),
        ('Graph variants', 'Graph-Variants', 0, 'The five graph variants and where each one stops or loops.'),
        ('MCP sequence', 'Execution-Sequence', 1, 'One request through the graph and the stock MCP server.')]),
    'Code-Mind': ('index.html', 'end-of-section:how', [
        ('Components', 'High-Level-Design', 1, 'The scripts and models behind CodeMind V1, from data to the editor.'),
        ('Build and release', 'Flow-Diagrams', 0, 'From the training corpus to the model on your laptop.'),
        ('Offline completion', 'Flow-Diagrams', 6, 'What happens between a pause in typing and the inline suggestion.')]),
}


def more(repo):
    wiki = f'<a href="{GH}{repo}/wiki" target="_blank" rel="noopener noreferrer">project wiki</a>'
    if repo == 'Code-Mind':
        return f'More in the {wiki}.'
    d = f'/{repo}/design/'
    return (f'For more, see the <a href="{d}">system diagram</a>, <a href="{d}flow/">flow diagrams</a>, '
            f'<a href="{d}hld/">high-level design</a>, <a href="{d}lld/">low-level design</a> and {wiki}.')


def wiki_diagram(wikis, repo, page, nth):
    text = (wikis / repo / f'{page}.md').read_text(encoding='utf-8').replace('\r', '')
    code = re.findall(r'```mermaid\s*\n(.*?)```', text, re.S)[nth].rstrip()
    if code.lstrip().startswith('sequenceDiagram'):
        code = code.replace('; ', ', ')  # Mermaid reads a semicolon in a message as a new line
    # The wiki has a light theme. Its custom colours are hard to read on these dark pages.
    if 'classDiagram' in code:  # otherwise __len__ is shown as bold "len"
        code = re.sub(r'__(\w+?)__', r'\\_\\_\1\\_\\_', code)
    return '\n'.join(l for l in code.split('\n') if not re.match(r'\s*(style|classDef|linkStyle) ', l))


def block(repo, tabs, wikis, sizes):
    names, panels = [], []
    for i, (tab, page, nth, caption) in enumerate(tabs, 1):
        size = sizes.get(f'{repo}:{page}:{nth}')
        dims = f' data-w="{size[0]}" data-h="{size[1]}"' if size else ''
        code = html.escape(wiki_diagram(wikis, repo, page, nth))
        names.append(f'<button type="button" role="tab" id="dia-tab-{i}" aria-controls="dia-panel-{i}">{html.escape(tab)}</button>')
        panels.append(f'<div class="dia-panel" id="dia-panel-{i}" role="tabpanel" aria-labelledby="dia-tab-{i}">\n<p class="dia-cap">{html.escape(caption)}</p>\n'
                      f'<div class="dia" tabindex="0" role="region" aria-label="Diagram: {html.escape(tab)}"><pre class="mermaid" data-label="{html.escape(tab)} diagram"{dims}>\n{code}\n</pre></div>\n</div>')
    return ('<!-- diagrams:start · from the project wiki, by su394611-del.github.io/tools/diagrams/build.py -->\n<div class="dia-set" v-pre>\n'
            '<h3 class="dia-heading">Interactive diagrams</h3>\n'
            f'<p class="dia-lead">Zoom in, drag around, or select a box to see what it connects to. {more(repo)}</p>\n'
            '<div class="dia-tabs" role="tablist" aria-label="Diagrams" hidden>' + ''.join(names) + '</div>\n' + '\n'.join(panels) + '\n</div>\n<!-- diagrams:end -->')


def after_div(page, start):
    """Position just after the <div> that opens at `start`."""
    depth = 0
    for m in re.compile(r'<(/?)div\b[^>]*>').finditer(page, start):
        depth += -1 if m.group(1) else 1
        if not depth:
            return m.end()
    raise ValueError('unclosed div')


def place(page, where, new):
    old = re.search(r'<!-- diagrams:start.*?<!-- diagrams:end -->', page, re.S)
    if old:
        return page[:old.start()] + new + page[old.end():]
    kind, key = where.split(':', 1)
    if kind == 'after':
        assert page.count(key) == 1, key
        at = after_div(page, page.index(key))
    else:
        start = re.search(rf'<section\b[^>]*\bid="{key}"', page).start()
        at = page.index('</section>', start)
    return page[:at] + '\n' + new + '\n' + page[at:]


def link_assets(page):
    page = re.sub(r'<link rel="stylesheet" href="/assets/diagrams/[^>]*>\n?|<script defer src="/assets/diagrams/[^>]*></script>\n?', '', page)
    page = page.replace('</head>', f'<link rel="stylesheet" href="{ASSETS}diagrams.css?v={VERSION}">\n</head>', 1)
    i = page.rindex('</body>')
    tags = ''.join(f'<script defer src="{ASSETS}{f}?v={VERSION}"></script>\n' for f in ('view.js', 'diagrams.js'))
    return page[:i] + tags + page[i:]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', type=Path, required=True)
    ap.add_argument('--wikis', type=Path, required=True)
    ap.add_argument('--sizes', type=Path, default=Path(__file__).with_name('sizes.json'))
    a = ap.parse_args()
    sizes = json.loads(a.sizes.read_text()) if a.sizes.exists() else {}
    for repo, (file, where, tabs) in SITES.items():
        path = a.root / repo / file
        with open(path, encoding='utf-8', newline='') as f:
            old = f.read()
        page = link_assets(place(old, where, block(repo, tabs, a.wikis, sizes)))
        if page != old:
            with open(path, 'w', encoding='utf-8', newline='') as f:
                f.write(page)
        print('changed' if page != old else 'same   ', repo)


if __name__ == '__main__':
    sys.exit(main())
