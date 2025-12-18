import React from 'react';
import './sideBar.css';

type Props = {
  brand: string;
  email: string;
  logoUrl?: string;
  checked: boolean;
  onToggle: () => void;
  index: number;
  count?: number;
};

const SubscriptionItem: React.FC<Props> = ({ brand, email, checked, onToggle, index, count }) => {
  return (
    <div className="subscription-item">
      <div className="sender-number">
        {index + 1}
      </div>
      <div className="sender-info">
        <div className="sender-name" title={brand}>{brand}</div>
        <div className="sender-email" title={email}>{email}</div>
        {count !== undefined && (
          <div className="email-count">{count} emails</div>
        )}
      </div>
      <input 
        type="checkbox" 
        checked={checked} 
        onChange={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        onClick={(e) => {
          e.stopPropagation();
        }}
      />
    </div>
  );
};

export default SubscriptionItem;
