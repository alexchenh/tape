-- Full access permissions changed. Anyone who chose it starts from Ask again and chooses it afresh.
UPDATE chat_settings SET mode = NULL WHERE mode = 'dangerously';
