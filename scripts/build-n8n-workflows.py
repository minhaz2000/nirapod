"""Builds n8n/*.workflow.json from the Code node scripts in n8n/code/ (so the JSON and the tested scripts match).

Usage: python scripts/build-n8n-workflows.py
No secrets: the scripts carry the placeholder REPLACE_WITH_N8N_WEBHOOK_SECRET and the app URL placeholder.
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
N8N = ROOT / 'n8n'
code = lambda name: (N8N / 'code' / name).read_text(encoding='utf-8')
TG_CRED = {'telegramApi': {'id': '', 'name': 'Nirapod Telegram bot'}}
APP_URL = 'https://YOUR-NIRAPOD-APP.vercel.app'


def node(name, type_, version, pos, params, **extra):
    n = {'parameters': params, 'id': name.lower().replace(' ', '-'), 'name': name, 'type': type_, 'typeVersion': version, 'position': pos}
    n.update(extra)
    return n


def link(*names):
    return {'main': [[{'node': n, 'type': 'main', 'index': 0} for n in names]]}


def if_true(field):
    return {
        'conditions': {
            'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose'},
            'conditions': [
                {'id': 'cond-1', 'leftValue': '={{ ' + field + ' }}', 'rightValue': True, 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}
            ],
            'combinator': 'and',
        },
        'options': {},
    }


alert = {
    'name': 'Nirapod — Telegram alert',
    'nodes': [
        node('Webhook', 'n8n-nodes-base.webhook', 2, [0, 0], {
            'httpMethod': 'POST', 'path': 'nirapod-alert', 'responseMode': 'responseNode', 'options': {'rawBody': True},
        }, webhookId='nirapod-alert'),
        node('Verify and build messages', 'n8n-nodes-base.code', 2, [220, 0], {'jsCode': code('alert-verify.js')}),
        node('Valid?', 'n8n-nodes-base.if', 2, [440, 0], if_true('$json.valid')),
        node('Send to Telegram', 'n8n-nodes-base.telegram', 1.2, [660, -100], {
            'chatId': '={{ $json.chatId }}', 'text': '={{ $json.text }}', 'additionalFields': {'appendAttribution': False, 'disable_web_page_preview': True},
        }, credentials=TG_CRED, continueOnFail=True),
        node('Respond OK', 'n8n-nodes-base.respondToWebhook', 1.1, [880, -100], {
            'respondWith': 'json', 'responseBody': '={{ { "ok": true } }}', 'options': {'responseCode': 200},
        }),
        node('Respond refused', 'n8n-nodes-base.respondToWebhook', 1.1, [660, 120], {
            'respondWith': 'json', 'responseBody': '={{ { "ok": false, "reason": $json.reason } }}', 'options': {'responseCode': 401},
        }),
    ],
    'connections': {
        'Webhook': link('Verify and build messages'),
        'Verify and build messages': link('Valid?'),
        'Valid?': {'main': [[{'node': 'Send to Telegram', 'type': 'main', 'index': 0}], [{'node': 'Respond refused', 'type': 'main', 'index': 0}]]},
        'Send to Telegram': link('Respond OK'),
    },
    'settings': {'executionOrder': 'v1'},
    'active': False,
}

linkwf = {
    'name': 'Nirapod — Telegram link',
    'nodes': [
        node('Telegram Trigger', 'n8n-nodes-base.telegramTrigger', 1.1, [0, 0], {'updates': ['message'], 'additionalFields': {}},
             credentials=TG_CRED, webhookId='nirapod-telegram-link'),
        node('Parse command', 'n8n-nodes-base.code', 2, [220, 0], {'jsCode': code('link-parse.js')}),
        node('Is link?', 'n8n-nodes-base.if', 2, [440, 0], if_true('$json.mode === "link"')),
        node('Link in Nirapod', 'n8n-nodes-base.httpRequest', 4.2, [660, -100], {
            'method': 'POST',
            'url': APP_URL + '/api/family/telegram/link',
            'sendHeaders': True,
            'headerParameters': {'parameters': [
                {'name': 'X-Nirapod-Timestamp', 'value': '={{ $json.ts }}'},
                {'name': 'X-Nirapod-Signature', 'value': '={{ $json.sig }}'},
                {'name': 'Content-Type', 'value': 'application/json'},
            ]},
            'sendBody': True, 'contentType': 'raw', 'rawContentType': 'application/json', 'body': '={{ $json.body }}',
            'options': {'response': {'response': {'fullResponse': True, 'neverError': True}}},
        }),
        node('Build reply', 'n8n-nodes-base.code', 2, [880, 0], {'jsCode': code('link-reply.js')}),
        node('Reply', 'n8n-nodes-base.telegram', 1.2, [1100, 0], {
            'chatId': '={{ $json.chatId }}', 'text': '={{ $json.text }}', 'additionalFields': {'appendAttribution': False},
        }, credentials=TG_CRED),
    ],
    'connections': {
        'Telegram Trigger': link('Parse command'),
        'Parse command': link('Is link?'),
        'Is link?': {'main': [[{'node': 'Link in Nirapod', 'type': 'main', 'index': 0}], [{'node': 'Build reply', 'type': 'main', 'index': 0}]]},
        'Link in Nirapod': link('Build reply'),
        'Build reply': link('Reply'),
    },
    'settings': {'executionOrder': 'v1'},
    'active': False,
}

for name, wf in [('telegram-alert.workflow.json', alert), ('telegram-link.workflow.json', linkwf)]:
    (N8N / name).write_text(json.dumps(wf, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('wrote', N8N / name)
